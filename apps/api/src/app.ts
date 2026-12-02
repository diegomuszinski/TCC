import { createHash, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import cors from "cors";
import { parse as parseCsv } from "csv-parse/sync";
import ExcelJS from "exceljs";
import express, { type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import multer from "multer";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { calculateExpression, type CtInput } from "./calculation.js";
import { prisma } from "./services.js";

type Role = "ADMIN" | "RESEARCHER" | "READER";
type AuthenticatedRequest = Request & { user?: { id: string; role: Role; name: string; email: string } };

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < 24) {
  throw new Error("JWT_SECRET deve estar definido e conter pelo menos 24 caracteres.");
}

const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? "uploads");
const app = express();
const asyncRoute = (handler: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(handler(req as AuthenticatedRequest, res, next)).catch(next);

app.use(helmet());
app.use(cors({ origin: process.env.WEB_ORIGIN?.split(",") ?? true }));
app.use(express.json({ limit: "6mb" }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const userSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  password: z.string().min(10).max(100),
});

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.post("/api/auth/register", authLimiter, asyncRoute(async (req, res) => {
  const input = userSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(input.password, 12);
  const user = await prisma.user.create({
    data: { name: input.name, email: input.email, passwordHash },
    select: { id: true, name: true, email: true, role: true },
  });
  res.status(201).json({ user });
}));

app.post("/api/auth/login", authLimiter, asyncRoute(async (req, res) => {
  const input = z.object({ email: z.string().email().transform((email) => email.toLowerCase()), password: z.string() }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || !(await bcrypt.compare(input.password, user.passwordHash))) {
    res.status(401).json({ error: "E-mail ou senha inválidos." });
    return;
  }
  const token = jwt.sign({ sub: user.id, role: user.role, name: user.name, email: user.email }, jwtSecret, { expiresIn: "8h" });
  res.json({ token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
}));

app.use("/api", (req: AuthenticatedRequest, res, next) => {
  if (req.path === "/health" || req.path === "/auth/login" || req.path === "/auth/register") return next();
  const header = req.header("authorization");
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Autenticação necessária." });
    return;
  }
  try {
    const payload = jwt.verify(header.slice(7), jwtSecret) as jwt.JwtPayload;
    if (typeof payload.sub !== "string" || !["ADMIN", "RESEARCHER", "READER"].includes(String(payload.role))) {
      res.status(401).json({ error: "Token inválido." });
      return;
    }
    req.user = {
      id: payload.sub,
      role: payload.role as Role,
      name: String(payload.name ?? ""),
      email: String(payload.email ?? ""),
    };
    next();
  } catch {
    res.status(401).json({ error: "Token inválido ou expirado." });
  }
});

function requireWrite(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (req.user?.role === "ADMIN" || req.user?.role === "RESEARCHER") return next();
  res.status(403).json({ error: "Seu perfil permite apenas consultar os dados." });
}

const writable = [requireWrite];
const projectOwnerWhere = (user: NonNullable<AuthenticatedRequest["user"]>) =>
  user.role === "ADMIN" ? {} : { ownerId: user.id };

async function findAccessibleProject(projectId: string, user: NonNullable<AuthenticatedRequest["user"]>) {
  return prisma.project.findFirst({ where: { id: projectId, ...projectOwnerWhere(user) } });
}

const createProjectSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().max(2000).optional().default(""),
  calibratorName: z.string().trim().min(2).max(100).default("Controle"),
});

app.get("/api/auth/me", (req: AuthenticatedRequest, res) => res.json({ user: req.user }));

app.get("/api/users", asyncRoute(async (req, res) => {
  if (req.user!.role !== "ADMIN") {
    res.status(403).json({ error: "Somente administradores podem consultar usuários." });
    return;
  }
  res.json(await prisma.user.findMany({ select: { id: true, name: true, email: true, role: true, createdAt: true }, orderBy: { name: "asc" } }));
}));

app.patch("/api/users/:id/role", ...writable, asyncRoute(async (req, res) => {
  if (req.user!.role !== "ADMIN") {
    res.status(403).json({ error: "Somente administradores podem alterar perfis." });
    return;
  }
  const id = z.string().uuid().parse(req.params.id);
  const { role } = z.object({ role: z.enum(["ADMIN", "RESEARCHER", "READER"]) }).parse(req.body);
  const user = await prisma.user.update({ where: { id }, data: { role }, select: { id: true, name: true, email: true, role: true } });
  res.json(user);
}));

app.get("/api/overview", asyncRoute(async (req, res) => {
  const user = req.user!;
  const where = projectOwnerWhere(user);
  const [projects, samples, assays, files, recentProjects, results] = await Promise.all([
    prisma.project.count({ where }),
    prisma.sample.count({ where: { project: where } }),
    prisma.assay.count({ where: { project: where } }),
    prisma.sequencingFile.count({ where: { project: where } }),
    prisma.project.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      take: 5,
      include: { groups: true, _count: { select: { samples: true, assays: true, files: true } } },
    }),
    prisma.expressionResult.findMany({
      where: { assay: { project: where } },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { sample: { include: { group: true } }, targetGene: true, assay: true },
    }),
  ]);
  res.json({ counts: { projects, samples, assays, files }, recentProjects, results });
}));

app.get("/api/projects", asyncRoute(async (req, res) => {
  const projects = await prisma.project.findMany({
    where: projectOwnerWhere(req.user!),
    orderBy: { updatedAt: "desc" },
    include: { groups: true, _count: { select: { samples: true, assays: true, files: true } } },
  });
  res.json(projects);
}));

app.post("/api/projects", ...writable, asyncRoute(async (req, res) => {
  const input = createProjectSchema.parse(req.body);
  const project = await prisma.project.create({
    data: {
      title: input.title,
      description: input.description,
      ownerId: req.user!.id,
      groups: { create: { name: input.calibratorName, isCalibrator: true } },
    },
    include: { groups: true },
  });
  res.status(201).json(project);
}));

app.patch("/api/projects/:projectId", ...writable, asyncRoute(async (req, res) => {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const input = z.object({
    title: z.string().trim().min(2).max(160).optional(),
    description: z.string().max(2000).optional(),
  }).refine((value) => Object.keys(value).length > 0, "Informe ao menos um campo para atualizar.").parse(req.body);
  if (!(await findAccessibleProject(projectId, req.user!))) {
    res.status(404).json({ error: "Projeto não encontrado." });
    return;
  }
  res.json(await prisma.project.update({
    where: { id: projectId },
    data: input,
    include: { groups: true },
  }));
}));

app.post("/api/projects/:projectId/groups", ...writable, asyncRoute(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(1).max(100), isCalibrator: z.boolean().default(false) }).parse(req.body);
  const projectId = z.string().uuid().parse(req.params.projectId);
  if (!(await findAccessibleProject(projectId, req.user!))) {
    res.status(404).json({ error: "Projeto não encontrado." });
    return;
  }
  const group = await prisma.$transaction(async (tx) => {
    if (input.isCalibrator) {
      await tx.group.updateMany({ where: { projectId }, data: { isCalibrator: false } });
    }
    return tx.group.create({ data: { ...input, projectId } });
  });
  res.status(201).json(group);
}));

app.patch("/api/projects/:projectId/groups/:groupId", ...writable, asyncRoute(async (req, res) => {
  const projectId = z.string().uuid().parse(req.params.projectId);
  const groupId = z.string().uuid().parse(req.params.groupId);
  const input = z.object({
    name: z.string().trim().min(1).max(100).optional(),
    isCalibrator: z.boolean().optional(),
  }).refine((value) => Object.keys(value).length > 0, "Informe ao menos um campo para atualizar.").parse(req.body);
  if (!(await findAccessibleProject(projectId, req.user!))) {
    res.status(404).json({ error: "Projeto não encontrado." });
    return;
  }
  const existing = await prisma.group.findFirst({ where: { id: groupId, projectId } });
  if (!existing) {
    res.status(404).json({ error: "Grupo não encontrado." });
    return;
  }
  if (input.isCalibrator === false && existing.isCalibrator) {
    throw Object.assign(new Error("O projeto precisa manter um grupo calibrador."), { status: 400 });
  }
  const group = await prisma.$transaction(async (tx) => {
    if (input.isCalibrator) {
      await tx.group.updateMany({ where: { projectId, id: { not: groupId } }, data: { isCalibrator: false } });
    }
    return tx.group.update({ where: { id: groupId }, data: input });
  });
  res.json(group);
}));

app.get("/api/samples", asyncRoute(async (req, res) => {
  const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
  const samples = await prisma.sample.findMany({
    where: {
      ...(projectId ? { projectId } : {}),
      project: projectOwnerWhere(req.user!),
    },
    orderBy: { createdAt: "desc" },
    include: { group: true, project: { select: { id: true, title: true } }, _count: { select: { readings: true, files: true } } },
  });
  res.json(samples);
}));

app.post("/api/samples", ...writable, asyncRoute(async (req, res) => {
  const input = z.object({
    projectId: z.string().uuid(),
    groupId: z.string().uuid(),
    code: z.string().trim().min(1).max(100),
    origin: z.string().max(160).optional().default(""),
    collectedAt: z.string().datetime().optional().nullable(),
    material: z.string().max(100).optional().default(""),
    notes: z.string().max(2000).optional().default(""),
    metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().default({}),
  }).parse(req.body);
  if (!(await findAccessibleProject(input.projectId, req.user!))) {
    res.status(404).json({ error: "Projeto não encontrado." });
    return;
  }
  const group = await prisma.group.findFirst({ where: { id: input.groupId, projectId: input.projectId } });
  if (!group) {
    res.status(400).json({ error: "O grupo selecionado não pertence ao projeto." });
    return;
  }
  const sample = await prisma.sample.create({
    data: { ...input, collectedAt: input.collectedAt ? new Date(input.collectedAt) : null },
    include: { group: true },
  });
  res.status(201).json(sample);
}));

app.get("/api/genes", asyncRoute(async (_req, res) => {
  res.json(await prisma.gene.findMany({ orderBy: { symbol: "asc" } }));
}));

app.post("/api/genes", ...writable, asyncRoute(async (req, res) => {
  const input = z.object({
    symbol: z.string().trim().min(1).max(80),
    name: z.string().max(160).optional().default(""),
    type: z.enum(["TARGET", "REFERENCE"]),
  }).parse(req.body);
  const gene = await prisma.gene.create({ data: input });
  res.status(201).json(gene);
}));

const readingSchema = z.object({
  sampleId: z.string().uuid(),
  geneId: z.string().uuid(),
  replicate: z.coerce.number().int().positive(),
  ct: z.union([z.number(), z.null()]),
});
const assaySchema = z.object({
  projectId: z.string().uuid(),
  name: z.string().trim().min(1).max(160),
  runDate: z.string().datetime().optional(),
  equipment: z.string().max(160).optional().default(""),
  notes: z.string().max(2000).optional().default(""),
  referenceGeneId: z.string().uuid(),
  readings: z.array(readingSchema).min(1).max(100000),
});

async function createAssay(input: z.infer<typeof assaySchema>, user: NonNullable<AuthenticatedRequest["user"]>) {
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, ...projectOwnerWhere(user) },
    include: { groups: { where: { isCalibrator: true } }, samples: true },
  });
  if (!project) throw Object.assign(new Error("Projeto não encontrado."), { status: 404 });
  if (project.groups.length === 0) throw Object.assign(new Error("Defina um grupo calibrador antes de calcular."), { status: 400 });
  const genes = await prisma.gene.findMany({ where: { id: { in: [...new Set([input.referenceGeneId, ...input.readings.map((row) => row.geneId)])] } } });
  const reference = genes.find((gene) => gene.id === input.referenceGeneId);
  if (!reference || reference.type !== "REFERENCE") throw Object.assign(new Error("Selecione um gene cadastrado como referência."), { status: 400 });
  const targets = genes.filter((gene) => gene.id !== input.referenceGeneId);
  if (targets.some((gene) => gene.type !== "TARGET")) throw Object.assign(new Error("As leituras devem usar somente genes-alvo e o gene de referência selecionado."), { status: 400 });
  const sampleIds = new Set(input.readings.map((row) => row.sampleId));
  const projectSamples = new Map(project.samples.filter((sample) => sampleIds.has(sample.id)).map((sample) => [sample.id, sample]));
  if (projectSamples.size !== sampleIds.size) throw Object.assign(new Error("Uma ou mais amostras não pertencem ao projeto selecionado."), { status: 400 });
  const targetGeneIds = [...new Set(input.readings.map((row) => row.geneId).filter((geneId) => geneId !== input.referenceGeneId))];
  if (!targetGeneIds.length) throw Object.assign(new Error("Inclua leituras para ao menos um gene-alvo."), { status: 400 });

  const calculation = calculateExpression({
    samples: [...projectSamples.values()].map(({ id, groupId }) => ({ id, groupId })),
    readings: input.readings as CtInput[],
    targetGeneIds,
    referenceGeneId: input.referenceGeneId,
    calibratorGroupIds: project.groups.map(({ id }) => id),
  });

  return prisma.$transaction(async (tx) => {
    const assay = await tx.assay.create({
      data: {
        projectId: input.projectId,
        name: input.name,
        runDate: input.runDate ? new Date(input.runDate) : new Date(),
        equipment: input.equipment,
        notes: input.notes,
        referenceGeneId: input.referenceGeneId,
      },
    });
    await tx.ctReading.createMany({ data: input.readings.map((row) => ({ ...row, assayId: assay.id })) });
    await tx.expressionResult.createMany({
      data: calculation.results.map((result) => ({ ...result, assayId: assay.id })),
    });
    return {
      assay,
      results: await tx.expressionResult.findMany({
        where: { assayId: assay.id },
        include: { sample: { include: { group: true } }, targetGene: true },
        orderBy: [{ targetGene: { symbol: "asc" } }, { sample: { code: "asc" } }],
      }),
      warnings: calculation.warnings,
    };
  });
}

app.get("/api/assays", asyncRoute(async (req, res) => {
  const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
  res.json(await prisma.assay.findMany({
    where: { ...(projectId ? { projectId } : {}), project: projectOwnerWhere(req.user!) },
    orderBy: { runDate: "desc" },
    include: { project: { select: { id: true, title: true } }, referenceGene: true, _count: { select: { readings: true, results: true } } },
  }));
}));

app.post("/api/assays", ...writable, asyncRoute(async (req, res) => {
  const result = await createAssay(assaySchema.parse(req.body), req.user!);
  res.status(201).json(result);
}));

app.post("/api/assays/import", ...writable, asyncRoute(async (req, res) => {
  const bodySchema = z.object({
    projectId: z.string().uuid(),
    name: z.string().trim().min(1).max(160),
    referenceGeneId: z.string().uuid(),
    equipment: z.string().max(160).optional().default(""),
    csv: z.string().min(1).max(5_000_000),
  });
  const input = bodySchema.parse(req.body);
  const rows = parseCsv(input.csv, { columns: true, skip_empty_lines: true, trim: true, bom: true }) as Array<Record<string, string>>;
  if (!rows.length) throw Object.assign(new Error("O CSV não contém leituras."), { status: 400 });
  const headers = Object.keys(rows[0]).map((header) => header.toLowerCase());
  const requiredHeaders = ["samplecode", "genesymbol", "replicate", "ct"];
  if (requiredHeaders.some((header) => !headers.includes(header))) {
    throw Object.assign(new Error("Cabeçalhos obrigatórios: sampleCode,geneSymbol,replicate,ct."), { status: 400 });
  }
  if (!(await findAccessibleProject(input.projectId, req.user!))) {
    throw Object.assign(new Error("Projeto não encontrado."), { status: 404 });
  }
  const [samples, genes] = await Promise.all([
    prisma.sample.findMany({ where: { projectId: input.projectId }, include: { project: true } }),
    prisma.gene.findMany(),
  ]);
  const sampleByCode = new Map(samples.map((sample) => [sample.code.toLowerCase(), sample]));
  const geneBySymbol = new Map(genes.map((gene) => [gene.symbol.toLowerCase(), gene]));
  const readings = rows.map((row) => {
    const normalized = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
    const sample = sampleByCode.get(normalized.samplecode.toLowerCase());
    const gene = geneBySymbol.get(normalized.genesymbol.toLowerCase());
    if (!sample || !gene) throw Object.assign(new Error(`Amostra ou gene não encontrado: ${normalized.samplecode} / ${normalized.genesymbol}.`), { status: 400 });
    const ctText = normalized.ct.trim();
    return {
      sampleId: sample.id,
      geneId: gene.id,
      replicate: Number(normalized.replicate),
      ct: !ctText || /^undetermined$/i.test(ctText) ? null : Number(ctText),
    };
  });
  const result = await createAssay(assaySchema.parse({
    projectId: input.projectId,
    name: input.name,
    referenceGeneId: input.referenceGeneId,
    equipment: input.equipment,
    readings,
  }), req.user!);
  res.status(201).json(result);
}));

app.get("/api/results", asyncRoute(async (req, res) => {
  const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
  const geneId = typeof req.query.geneId === "string" ? req.query.geneId : undefined;
  const groupId = typeof req.query.groupId === "string" ? req.query.groupId : undefined;
  const rows = await prisma.expressionResult.findMany({
    where: {
      ...(geneId ? { targetGeneId: geneId } : {}),
      ...(groupId ? { sample: { groupId } } : {}),
      assay: { ...(projectId ? { projectId } : {}), project: projectOwnerWhere(req.user!) },
    },
    orderBy: [{ createdAt: "desc" }, { sample: { code: "asc" } }],
    include: {
      sample: { include: { group: true, project: { select: { id: true, title: true } } } },
      targetGene: true,
      assay: true,
    },
  });
  res.json(rows);
}));

app.get("/api/search", asyncRoute(async (req, res) => {
  const query = z.string().trim().min(1).max(100).parse(req.query.q);
  const projects = await prisma.project.findMany({
    where: {
      ...projectOwnerWhere(req.user!),
      OR: [{ title: { contains: query, mode: "insensitive" } }, { description: { contains: query, mode: "insensitive" } }],
    },
    take: 10,
  });
  const samples = await prisma.sample.findMany({
    where: {
      project: projectOwnerWhere(req.user!),
      OR: [{ code: { contains: query, mode: "insensitive" } }, { origin: { contains: query, mode: "insensitive" } }],
    },
    include: { group: true, project: { select: { id: true, title: true } } },
    take: 20,
  });
  const genes = await prisma.gene.findMany({
    where: { OR: [{ symbol: { contains: query, mode: "insensitive" } }, { name: { contains: query, mode: "insensitive" } }] },
    take: 10,
  });
  res.json({ projects, samples, genes });
}));

const acceptedExtensions = new Set([".fasta", ".fa", ".fastq", ".fq", ".qc", ".txt"]);
const fileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: 1 },
});

app.get("/api/sequencing-files", asyncRoute(async (req, res) => {
  const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
  const files = await prisma.sequencingFile.findMany({
    where: { ...(projectId ? { projectId } : {}), project: projectOwnerWhere(req.user!) },
    orderBy: { createdAt: "desc" },
    include: { sample: true, project: { select: { id: true, title: true } } },
  });
  res.json(files.map(({ sizeBytes, ...file }) => ({ ...file, sizeBytes: sizeBytes.toString() })));
}));

app.post("/api/sequencing-files", ...writable, fileUpload.single("file"), asyncRoute(async (req, res) => {
  if (!req.file) throw Object.assign(new Error("Selecione um arquivo para enviar."), { status: 400 });
  const input = z.object({
    projectId: z.string().uuid(),
    sampleId: z.string().uuid(),
    platform: z.string().max(120).optional().default(""),
    runIdentifier: z.string().max(160).optional().default(""),
  }).parse(req.body);
  if (!(await findAccessibleProject(input.projectId, req.user!))) {
    throw Object.assign(new Error("Projeto não encontrado."), { status: 404 });
  }
  const sample = await prisma.sample.findFirst({ where: { id: input.sampleId, projectId: input.projectId } });
  if (!sample) throw Object.assign(new Error("A amostra não pertence ao projeto selecionado."), { status: 400 });
  const originalName = path.basename(req.file.originalname).slice(0, 240);
  const lowerName = originalName.toLowerCase();
  const extension = [".fastq.gz", ".fasta.gz", ".fq.gz", ".fa.gz"].find((item) => lowerName.endsWith(item))
    ?? path.extname(lowerName);
  if (!acceptedExtensions.has(extension) && ![".fastq.gz", ".fasta.gz", ".fq.gz", ".fa.gz"].includes(extension)) {
    throw Object.assign(new Error("Formato não permitido. Use FASTA, FASTQ ou relatório QC em texto."), { status: 400 });
  }
  await mkdir(uploadDir, { recursive: true });
  const storedName = `${randomUUID()}${extension}`;
  const filePath = path.join(uploadDir, storedName);
  const sha256 = createHash("sha256").update(req.file.buffer).digest("hex");
  await writeFile(filePath, req.file.buffer, { flag: "wx" });
  try {
    const file = await prisma.sequencingFile.create({
      data: {
        ...input,
        originalName,
        storedName,
        format: extension.replace(/^\./, "").toUpperCase(),
        sizeBytes: BigInt(req.file.size),
        sha256,
      },
      include: { sample: true },
    });
    res.status(201).json({ ...file, sizeBytes: file.sizeBytes.toString() });
  } catch (error) {
    await unlink(filePath).catch((cleanupError: NodeJS.ErrnoException) => {
      if (cleanupError.code !== "ENOENT") throw cleanupError;
    });
    throw error;
  }
}));

app.get("/api/sequencing-files/:id/download", asyncRoute(async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const file = await prisma.sequencingFile.findFirst({
    where: { id, project: projectOwnerWhere(req.user!) },
  });
  if (!file) {
    res.status(404).json({ error: "Arquivo não encontrado." });
    return;
  }
  res.download(path.join(uploadDir, file.storedName), file.originalName);
}));

async function getExportRows(user: NonNullable<AuthenticatedRequest["user"]>) {
  return prisma.expressionResult.findMany({
    where: { assay: { project: projectOwnerWhere(user) } },
    orderBy: [{ assay: { runDate: "desc" } }, { sample: { code: "asc" } }],
    include: {
      sample: { include: { group: true, project: true } },
      targetGene: true,
      assay: { include: { referenceGene: true } },
    },
  });
}

const exportHeaders = [
  "Projeto", "Ensaio", "Amostra", "Grupo", "Gene-alvo", "Gene de referência",
  "Ct médio alvo", "Ct médio referência", "DP alvo", "DP referência", "Delta Ct", "Delta Delta Ct", "Fold Change", "Aviso",
];
function exportValues(row: Awaited<ReturnType<typeof getExportRows>>[number]) {
  return [
    row.sample.project.title, row.assay.name, row.sample.code, row.sample.group.name,
    row.targetGene.symbol, row.assay.referenceGene.symbol, row.targetMeanCt, row.referenceMeanCt,
    row.targetStdDev, row.referenceStdDev, row.deltaCt, row.deltaDeltaCt, row.foldChange, row.warning ?? "",
  ];
}
const csvCell = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;

app.get("/api/exports/results.csv", asyncRoute(async (req, res) => {
  const rows = await getExportRows(req.user!);
  const content = [exportHeaders, ...rows.map(exportValues)].map((row) => row.map(csvCell).join(",")).join("\r\n");
  res.type("text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="resultados-rt-qpcr.csv"');
  res.send(`\uFEFF${content}`);
}));

app.get("/api/exports/results.xlsx", asyncRoute(async (req, res) => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Resultados RT-qPCR");
  sheet.addRow(exportHeaders);
  for (const row of await getExportRows(req.user!)) sheet.addRow(exportValues(row));
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF153A36" } };
  sheet.columns.forEach((column) => { column.width = 20; });
  const buffer = await workbook.xlsx.writeBuffer();
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", 'attachment; filename="resultados-rt-qpcr.xlsx"');
  res.send(Buffer.from(buffer));
}));

app.get("/api/exports/results.pdf", asyncRoute(async (req, res) => {
  const rows = await getExportRows(req.user!);
  res.type("application/pdf");
  res.setHeader("Content-Disposition", 'attachment; filename="relatorio-rt-qpcr.pdf"');
  const document = new PDFDocument({ margin: 40, size: "A4", layout: "landscape" });
  document.pipe(res);
  document.fontSize(18).text("Relatório de expressão gênica RT-qPCR", { align: "center" });
  document.moveDown().fontSize(9).fillColor("#475569");
  document.text("Resultados calculados pelo método 2^-ΔΔCt. A validade biológica depende da qualidade do ensaio.");
  document.moveDown();
  for (const row of rows) {
    const values = exportValues(row);
    document.fillColor("#153a36").fontSize(10).text(`${values[0]} · ${values[2]} · ${values[4]}`);
    document.fillColor("#334155").fontSize(9).text(
      `Grupo: ${values[3]} | Ensaio: ${values[1]} | ΔCt: ${row.deltaCt.toFixed(4)} | ΔΔCt: ${row.deltaDeltaCt.toFixed(4)} | Fold Change: ${row.foldChange.toPrecision(5)}${row.warning ? ` | Aviso: ${row.warning}` : ""}`,
    );
    document.moveDown(0.5);
  }
  document.end();
}));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) {
    res.status(400).json({ error: "Dados inválidos.", details: error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) });
    return;
  }
  if (error instanceof multer.MulterError) {
    res.status(error.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "O limite de arquivo é 100 MB." : error.message });
    return;
  }
  const candidate = error as { status?: number; code?: string; message?: string };
  if (candidate.code === "P2002") {
    res.status(409).json({ error: "Já existe um registro com esse identificador único." });
    return;
  }
  if (candidate.code === "P2003" || candidate.code === "P2014") {
    res.status(409).json({ error: "A operação violaria vínculos existentes no banco de dados." });
    return;
  }
  console.error("API request failed:", error);
  res.status(candidate.status ?? 500).json({ error: candidate.status ? candidate.message : "Não foi possível concluir a operação." });
});

export function createServer() {
  return app;
}
