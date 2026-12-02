import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  Activity, ArrowDownToLine, Beaker, Check, ChevronDown, CircleHelp, Dna, FileSpreadsheet, Files,
  FlaskConical, FolderKanban, LayoutDashboard, LogOut, Microscope, Pencil, Plus, Search, ShieldCheck,
  TriangleAlert, Users, X,
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  api, download, type Gene, type Project, type Result, type Sample, type SequencingFile, type User,
} from "./api";

type Page = "overview" | "projects" | "samples" | "genes" | "assays" | "files" | "results";
type Overview = {
  counts: { projects: number; samples: number; assays: number; files: number };
  recentProjects: Project[];
  results: Result[];
};
type AssayResponse = { assay: { id: string }; results: Result[]; warnings: string[] };

const pageDetails: Record<Page, { label: string; icon: typeof LayoutDashboard }> = {
  overview: { label: "Visão geral", icon: LayoutDashboard },
  projects: { label: "Projetos", icon: FolderKanban },
  samples: { label: "Amostras", icon: Users },
  genes: { label: "Genes", icon: Dna },
  assays: { label: "Ensaios RT-qPCR", icon: FlaskConical },
  files: { label: "Sequenciamento", icon: Files },
  results: { label: "Resultados", icon: Activity },
};

function AuthScreen({ onLogin }: { onLogin: (user: User, token?: string) => void }) {
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      name: String(form.get("name") ?? ""),
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    };
    setBusy(true);
    setError("");
    try {
      if (register) {
        await api("/auth/register", { method: "POST", body: JSON.stringify(payload) });
      }
      const result = await api<{ token: string; user: User }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: payload.email, password: payload.password }),
      });
      localStorage.setItem("molecular-lab-token", result.token);
      onLogin(result.user, result.token);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Não foi possível autenticar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-brand">
        <div className="brand-mark"><Microscope size={23} /></div>
        <span className="eyebrow">LABORATORY DATA PLATFORM</span>
        <h1>Ciência bem<br />organizada.</h1>
        <p>Uma visão clara de cada amostra, cada ensaio e cada resultado.</p>
        <div className="auth-feature"><Check size={16} /> Cálculos reprodutíveis de expressão gênica</div>
        <div className="auth-feature"><Check size={16} /> Rastreabilidade entre amostras e sequenciamento</div>
      </section>
      <section className="auth-panel">
        <div className="auth-card">
          <div className="brand-mark small"><Dna size={20} /></div>
          <span className="eyebrow">MOLECULAR LAB</span>
          <h2>{register ? "Criar sua conta" : "Bem-vindo de volta"}</h2>
          <p className="muted">{register ? "Cadastre-se para começar a organizar seus dados." : "Acesse seu espaço de pesquisa."}</p>
          <form onSubmit={submit} className="form-stack">
            {register && <Field label="Nome" name="name" placeholder="Seu nome" required minLength={2} />}
            <Field label="E-mail" name="email" type="email" placeholder="voce@laboratorio.edu" required />
            <Field label="Senha" name="password" type="password" placeholder="Mínimo de 10 caracteres" required minLength={10} />
            {error && <Notice kind="error">{error}</Notice>}
            <button className="button primary full" disabled={busy}>{busy ? "Aguarde..." : register ? "Criar conta" : "Entrar"} <span>→</span></button>
          </form>
          <p className="auth-switch">
            {register ? "Já tem uma conta?" : "Primeiro acesso?"}{" "}
            <button type="button" className="text-button" onClick={() => { setRegister(!register); setError(""); }}>
              {register ? "Entrar" : "Criar conta"}
            </button>
          </p>
          <div className="security-note"><ShieldCheck size={15} /> Acesso protegido e dados isolados por usuário</div>
        </div>
      </section>
    </main>
  );
}

function Field({
  label, name, type = "text", required = false, placeholder, minLength, value, onChange,
  defaultValue,
}: {
  label: string; name: string; type?: string; required?: boolean; placeholder?: string;
  minLength?: number; value?: string; defaultValue?: string; onChange?: (value: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        name={name}
        type={type}
        required={required}
        minLength={minLength}
        placeholder={placeholder}
        value={value}
        defaultValue={defaultValue}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      />
    </label>
  );
}

function SelectField({
  label, value, onChange, children, required = true, name,
}: { label: string; value: string; onChange: (value: string) => void; children: ReactNode; required?: boolean; name?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select name={name} value={value} onChange={(event) => onChange(event.target.value)} required={required}>
        {children}
      </select>
    </label>
  );
}

function Notice({ kind, children }: { kind: "error" | "success" | "warning"; children: ReactNode }) {
  const Icon = kind === "error" ? TriangleAlert : kind === "warning" ? CircleHelp : Check;
  return <div className={`notice ${kind}`}><Icon size={16} /> <span>{children}</span></div>;
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return <div className="empty-state"><div className="empty-icon"><Beaker size={22} /></div><strong>{title}</strong><p>{text}</p></div>;
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [page, setPage] = useState<Page>("overview");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [genes, setGenes] = useState<Gene[]>([]);
  const [results, setResults] = useState<Result[]>([]);
  const [files, setFiles] = useState<SequencingFile[]>([]);
  const [selectedProject, setSelectedProject] = useState("");
  const [selectedGene, setSelectedGene] = useState("");
  const [selectedGroup, setSelectedGroup] = useState("");
  const [selectedSample, setSelectedSample] = useState("");
  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState<{ projects: Project[]; samples: Sample[]; genes: Gene[] } | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [busy, setBusy] = useState(false);

  const canWrite = user?.role !== "READER";
  const project = projects.find((item) => item.id === selectedProject);
  const projectSamples = samples.filter((sample) => sample.projectId === selectedProject);
  const referenceGenes = genes.filter((gene) => gene.type === "REFERENCE");
  const targetGenes = genes.filter((gene) => gene.type === "TARGET");

  async function loadData() {
    const [overviewData, projectData, sampleData, geneData, resultData, fileData] = await Promise.all([
      api<Overview>("/overview"),
      api<Project[]>("/projects"),
      api<Sample[]>("/samples"),
      api<Gene[]>("/genes"),
      api<Result[]>("/results"),
      api<SequencingFile[]>("/sequencing-files"),
    ]);
    setOverview(overviewData);
    setProjects(projectData);
    setSamples(sampleData);
    setGenes(geneData);
    setResults(resultData);
    setFiles(fileData);
    setSelectedProject((current) => current && projectData.some((item) => item.id === current) ? current : projectData[0]?.id ?? "");
  }

  useEffect(() => {
    if (!localStorage.getItem("molecular-lab-token")) return;
    api<{ user: User }>("/auth/me")
      .then(({ user: current }) => setUser(current))
      .catch(() => localStorage.removeItem("molecular-lab-token"));
  }, []);

  useEffect(() => {
    if (!user) return;
    loadData().catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Falha ao carregar os dados."));
  }, [user]);

  async function action<T>(operation: () => Promise<T>, message: string | ((result: T) => string)) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const result = await operation();
      await loadData();
      setSuccess(typeof message === "string" ? message : message(result));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "A operação falhou.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!search.trim()) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(() => {
      api<typeof searchResults>(`/search?q=${encodeURIComponent(search.trim())}`)
        .then((data) => setSearchResults(data))
        .catch((searchError) => setError(searchError instanceof Error ? searchError.message : "Busca indisponível."));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const visibleResults = useMemo(() => results.filter((result) =>
    (!selectedProject || result.sample.project?.id === selectedProject)
      && (!selectedGene || result.targetGene.id === selectedGene)
      && (!selectedGroup || result.sample.group.id === selectedGroup)
      && (!selectedSample || result.sample.id === selectedSample),
  ), [results, selectedProject, selectedGene, selectedGroup, selectedSample, project]);

  if (!user) return <AuthScreen onLogin={(nextUser) => setUser(nextUser)} />;

  function signOut() {
    localStorage.removeItem("molecular-lab-token");
    setUser(null);
    setOverview(null);
  }

  function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void action(() => api("/projects", { method: "POST", body: JSON.stringify(data) }), "Projeto criado com grupo calibrador.");
    event.currentTarget.reset();
  }

  function updateProject(event: FormEvent<HTMLFormElement>, projectId: string) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void action(() => api(`/projects/${projectId}`, { method: "PATCH", body: JSON.stringify(data) }), "Projeto atualizado.");
  }

  function createSample(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (typeof data.collectedAt === "string" && data.collectedAt) data.collectedAt = `${data.collectedAt}T00:00:00.000Z`;
    void action(() => api("/samples", { method: "POST", body: JSON.stringify(data) }), "Amostra cadastrada.");
    event.currentTarget.reset();
  }

  function createGene(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void action(() => api("/genes", { method: "POST", body: JSON.stringify(data) }), "Gene cadastrado.");
    event.currentTarget.reset();
  }

  function createGroup(event: FormEvent<HTMLFormElement>, projectId: string) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void action(() => api(`/projects/${projectId}/groups`, {
      method: "POST",
      body: JSON.stringify({ name: data.name, isCalibrator: data.isCalibrator === "on" }),
    }), "Grupo experimental adicionado.");
    event.currentTarget.reset();
  }

  function updateGroup(event: FormEvent<HTMLFormElement>, projectId: string, groupId: string) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void action(() => api(`/projects/${projectId}/groups/${groupId}`, {
      method: "PATCH",
      body: JSON.stringify({ name: data.name, isCalibrator: data.isCalibrator === "on" }),
    }), "Grupo atualizado.");
  }

  function createAssay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const csv = String(form.get("csv") ?? "");
    const lines = csv.trim().split(/\r?\n/);
    if (lines.length < 2) {
      setError("Inclua o cabeçalho e pelo menos uma leitura no CSV.");
      return;
    }
    const headers = lines[0].split(",").map((header) => header.trim().toLowerCase());
    const columns = ["samplecode", "genesymbol", "replicate", "ct"];
    if (columns.some((column) => !headers.includes(column))) {
      setError("O CSV precisa das colunas sampleCode,geneSymbol,replicate,ct.");
      return;
    }
    const formData = {
      projectId: selectedProject,
      name: String(form.get("name") ?? ""),
      equipment: String(form.get("equipment") ?? ""),
      referenceGeneId: String(form.get("referenceGeneId") ?? ""),
      csv,
    };
    void action(async () => {
      return api<AssayResponse>("/assays/import", { method: "POST", body: JSON.stringify(formData) });
    }, (result) => {
      return result.warnings.length
        ? `Ensaio calculado com ${result.warnings.length} aviso(s): ${result.warnings.slice(0, 2).join(" ")}`
        : "Ensaio calculado e resultados salvos.";
    });
    event.currentTarget.reset();
  }

  function uploadFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action(() => api("/sequencing-files", { method: "POST", body: form }), "Arquivo armazenado e vinculado à amostra.");
    event.currentTarget.reset();
  }

  const renderPage = () => {
    if (page === "overview") return <OverviewPage overview={overview} results={results} projects={projects} onPage={setPage} />;
    if (page === "projects") return (
      <ProjectsPage projects={projects} canWrite={!!canWrite} onCreate={createProject} onGroup={createGroup}
        onUpdateProject={updateProject} onUpdateGroup={updateGroup} busy={busy} />
    );
    if (page === "samples") return (
      <SamplesPage projects={projects} samples={samples} selectedProject={selectedProject} setSelectedProject={setSelectedProject}
        project={project} onCreate={createSample} canWrite={!!canWrite} busy={busy} />
    );
    if (page === "genes") return <GenesPage genes={genes} onCreate={createGene} canWrite={!!canWrite} busy={busy} />;
    if (page === "assays") return (
      <AssaysPage projects={projects} project={project} selectedProject={selectedProject} setSelectedProject={setSelectedProject}
        samples={projectSamples} referenceGenes={referenceGenes} targetGenes={targetGenes} onCreate={createAssay}
        canWrite={!!canWrite} busy={busy} />
    );
    if (page === "files") return (
      <FilesPage projects={projects} selectedProject={selectedProject} setSelectedProject={setSelectedProject}
        samples={projectSamples} files={files} onUpload={uploadFile} canWrite={!!canWrite} busy={busy} />
    );
    return (
      <ResultsPage projects={projects} selectedProject={selectedProject} setSelectedProject={(id) => { setSelectedProject(id); setSelectedGroup(""); setSelectedSample(""); }}
        genes={targetGenes} selectedGene={selectedGene} setSelectedGene={setSelectedGene}
        samples={samples} selectedGroup={selectedGroup} setSelectedGroup={setSelectedGroup}
        selectedSample={selectedSample} setSelectedSample={setSelectedSample}
        results={visibleResults} onDownload={(format) => download(`/exports/results.${format}`, `resultados-rt-qpcr.${format}`)} />
    );
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark"><Microscope size={21} /></div>
          <div><strong>molecular<span>lab</span></strong><small>RESEARCH WORKSPACE</small></div>
        </div>
        <div className="nav-caption">ESPAÇO DE TRABALHO</div>
        <nav className="main-nav">
          {(Object.keys(pageDetails) as Page[]).map((key) => {
            const { label, icon: Icon } = pageDetails[key];
            return <button key={key} className={`nav-item ${page === key ? "active" : ""}`} onClick={() => { setPage(key); setError(""); setSuccess(""); }}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>{key === "results" && results.length > 0 && <span className="nav-count">{results.length}</span>}
            </button>;
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip"><div className="tip-icon"><ShieldCheck size={17} /></div><strong>Seus dados, com contexto.</strong><p>Resultados sempre vinculados ao ensaio de origem.</p></div>
          <div className="profile-row">
            <div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div>
            <div className="profile-meta"><strong>{user.name}</strong><span>{user.role === "READER" ? "Leitor" : "Pesquisador"}</span></div>
            <button className="icon-button" title="Sair" onClick={signOut}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Laboratório</span><span className="crumb-slash">/</span><strong>{pageDetails[page].label}</strong></div>
          <div className="top-actions">
            <div className="global-search">
              <Search size={16} />
              <input aria-label="Buscar em projetos, amostras e genes" placeholder="Buscar em tudo..." value={search} onChange={(event) => setSearch(event.target.value)} />
              <kbd>⌘ K</kbd>
              {searchResults && <div className="search-popover">
                {searchResults.projects.map((item) => <button key={item.id} onClick={() => { setPage("projects"); setSearch(""); }}><FolderKanban size={15} /><span>{item.title}<small>Projeto</small></span></button>)}
                {searchResults.samples.map((item) => <button key={item.id} onClick={() => { setPage("samples"); setSelectedProject(item.projectId); setSearch(""); }}><Users size={15} /><span>{item.code}<small>Amostra · {item.project.title}</small></span></button>)}
                {searchResults.genes.map((item) => <button key={item.id} onClick={() => { setPage("genes"); setSearch(""); }}><Dna size={15} /><span>{item.symbol}<small>Gene</small></span></button>)}
                {!searchResults.projects.length && !searchResults.samples.length && !searchResults.genes.length && <p>Nenhum resultado.</p>}
              </div>}
            </div>
            <div className="live-status"><span /> Sistema operacional</div>
          </div>
        </header>
        <div className="content-wrap">
          <div className="page-heading">
            <div><div className="eyebrow">MOLECULAR LAB · {new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" }).toUpperCase()}</div><h1>{pageDetails[page].label}</h1></div>
                  {page === "results" && <button className="button secondary" onClick={() => void download("/exports/results.csv", "resultados-rt-qpcr.csv")}><ArrowDownToLine size={16} /> Exportar CSV</button>}
          </div>
          {(error || success) && <div className="global-notices">
            {error && <Notice kind="error">{error}<button className="dismiss" onClick={() => setError("")}><X size={14} /></button></Notice>}
            {success && <Notice kind="success">{success}<button className="dismiss" onClick={() => setSuccess("")}><X size={14} /></button></Notice>}
          </div>}
          {renderPage()}
          <footer className="app-footer"><span>MOLECULAR LAB · Plataforma de gestão científica</span><span>Dados organizados. Ciência reprodutível.</span></footer>
        </div>
      </main>
    </div>
  );
}

function OverviewPage({ overview, results, projects, onPage }: {
  overview: Overview | null; results: Result[]; projects: Project[]; onPage: (page: Page) => void;
}) {
  const stats = [
    { label: "Projetos ativos", value: overview?.counts.projects ?? 0, icon: FolderKanban, tone: "mint", page: "projects" as Page },
    { label: "Amostras rastreadas", value: overview?.counts.samples ?? 0, icon: Users, tone: "blue", page: "samples" as Page },
    { label: "Ensaios RT-qPCR", value: overview?.counts.assays ?? 0, icon: FlaskConical, tone: "violet", page: "assays" as Page },
    { label: "Arquivos NGS", value: overview?.counts.files ?? 0, icon: Files, tone: "amber", page: "files" as Page },
  ];
  return (
    <>
      <section className="welcome-banner">
        <div><div className="welcome-kicker"><span className="green-dot" /> SEU LABORATÓRIO, EM CONTEXTO</div><h2>Da bancada ao resultado,<br />tudo conectado.</h2><p>Acompanhe seus projetos e transforme dados experimentais em resultados rastreáveis.</p></div>
        <div className="banner-art"><div className="art-ring ring-one" /><div className="art-ring ring-two" /><div className="art-orb"><Dna size={38} /></div><span className="art-dot dot-a" /><span className="art-dot dot-b" /><span className="art-dot dot-c" /></div>
      </section>
      <section className="stats-grid">
        {stats.map(({ label, value, icon: Icon, tone, page }) => <button className="stat-card" key={label} onClick={() => onPage(page)}>
          <div className={`stat-icon ${tone}`}><Icon size={18} /></div><span className="stat-label">{label}</span><strong>{value}</strong><span className="stat-foot">Ver detalhes <span>↗</span></span>
        </button>)}
      </section>
      <section className="two-column dashboard-grid">
        <div className="panel">
          <div className="panel-header"><div><span className="eyebrow">ACOMPANHAMENTO</span><h3>Projetos recentes</h3></div><button className="text-button" onClick={() => onPage("projects")}>Ver todos →</button></div>
          {projects.length === 0 ? <EmptyState title="Seu primeiro projeto começa aqui" text="Cadastre um projeto para reunir grupos, amostras e análises em um só lugar." /> :
            <div className="project-list">{projects.slice(0, 5).map((item) => <div className="project-row" key={item.id}>
              <div className="project-monogram">{item.title.slice(0, 1).toUpperCase()}</div>
              <div className="project-row-main"><strong>{item.title}</strong><span>{item.groups.length} grupos · {item._count?.samples ?? 0} amostras</span></div>
              <div className="project-row-count">{item._count?.assays ?? 0}<small>ensaios</small></div><ChevronDown size={16} className="row-chevron" />
            </div>)}</div>}
        </div>
        <div className="panel quick-panel">
          <div className="panel-header"><div><span className="eyebrow">ATALHOS</span><h3>Continuar trabalhando</h3></div><div className="soft-icon"><Activity size={17} /></div></div>
          <button className="quick-link" onClick={() => onPage("assays")}><div className="quick-icon"><FlaskConical size={17} /></div><div><strong>Registrar ensaio</strong><span>Importar Ct e calcular expressão</span></div><span className="quick-arrow">↗</span></button>
          <button className="quick-link" onClick={() => onPage("samples")}><div className="quick-icon blue"><Users size={17} /></div><div><strong>Cadastrar amostras</strong><span>Adicionar metadados e grupos</span></div><span className="quick-arrow">↗</span></button>
          <button className="quick-link" onClick={() => onPage("files")}><div className="quick-icon amber"><Files size={17} /></div><div><strong>Vincular sequenciamento</strong><span>FASTA, FASTQ e relatórios QC</span></div><span className="quick-arrow">↗</span></button>
        </div>
      </section>
      <section className="panel recent-results">
        <div className="panel-header"><div><span className="eyebrow">ANÁLISES RECENTES</span><h3>Últimos resultados de expressão</h3></div><button className="text-button" onClick={() => onPage("results")}>Ver resultados →</button></div>
        {results.length === 0 ? <EmptyState title="Nenhum resultado calculado" text="Os resultados de expressão serão exibidos após a execução de um ensaio RT-qPCR." /> :
          <ResultTable rows={results.slice(0, 6)} />}
      </section>
    </>
  );
}

function ProjectsPage({ projects, canWrite, onCreate, onGroup, onUpdateProject, onUpdateGroup, busy }: {
  projects: Project[]; canWrite: boolean; onCreate: (event: FormEvent<HTMLFormElement>) => void;
  onGroup: (event: FormEvent<HTMLFormElement>, projectId: string) => void;
  onUpdateProject: (event: FormEvent<HTMLFormElement>, projectId: string) => void;
  onUpdateGroup: (event: FormEvent<HTMLFormElement>, projectId: string, groupId: string) => void; busy: boolean;
}) {
  const [editingProject, setEditingProject] = useState("");
  const [editingGroup, setEditingGroup] = useState("");
  return (
    <div className="two-column data-layout">
      <section className="panel data-panel">
        <div className="panel-header"><div><span className="eyebrow">ESPAÇO DE PESQUISA</span><h3>Projetos e grupos</h3></div><span className="pill">{projects.length} projetos</span></div>
        {projects.length === 0 ? <EmptyState title="Nenhum projeto cadastrado" text="Crie um projeto para organizar os dados e definir o grupo calibrador." /> :
          <div className="project-cards">{projects.map((item) => <article className="project-card" key={item.id}>
            <div className="project-card-heading"><div className="project-monogram">{item.title.slice(0, 1).toUpperCase()}</div><div><h4>{item.title}</h4><p>{item.description || "Sem descrição"}</p></div>{canWrite && <button className="icon-button" title="Editar projeto" onClick={() => setEditingProject(editingProject === item.id ? "" : item.id)}><Pencil size={14} /></button>}</div>
            {editingProject === item.id && <form className="edit-project-form" onSubmit={(event) => { onUpdateProject(event, item.id); setEditingProject(""); }}>
              <Field label="Nome do projeto" name="title" defaultValue={item.title} required />
              <Field label="Descrição" name="description" defaultValue={item.description} />
              <button className="button secondary" disabled={busy}><Check size={14} /> Salvar alterações</button>
            </form>}
            <div className="project-metrics"><span><Users size={14} /> {item._count?.samples ?? 0} amostras</span><span><FlaskConical size={14} /> {item._count?.assays ?? 0} ensaios</span><span><Files size={14} /> {item._count?.files ?? 0} arquivos</span></div>
            <div className="group-chips">{item.groups.map((group) => <span className={`group-chip ${group.isCalibrator ? "calibrator" : ""}`} key={group.id}>{group.isCalibrator && <Check size={12} />}{group.name}{group.isCalibrator && <small>CALIBRADOR</small>}{canWrite && <button type="button" className="chip-edit" title="Editar grupo" onClick={() => setEditingGroup(editingGroup === group.id ? "" : group.id)}><Pencil size={10} /></button>}</span>)}</div>
            {item.groups.map((group) => editingGroup === group.id && <form className="edit-group-form" key={`edit-${group.id}`} onSubmit={(event) => { onUpdateGroup(event, item.id, group.id); setEditingGroup(""); }}>
              <input name="name" aria-label="Nome do grupo" defaultValue={group.name} required />
              <label className="checkbox-label"><input name="isCalibrator" type="checkbox" defaultChecked={group.isCalibrator} /> Calibrador</label>
              <button className="icon-button add-button" title="Salvar grupo"><Check size={14} /></button>
            </form>)}
            {canWrite && <form className="inline-group-form" onSubmit={(event) => onGroup(event, item.id)}>
              <input name="name" placeholder="Novo grupo experimental" required aria-label="Nome do grupo experimental" />
              <label className="checkbox-label"><input name="isCalibrator" type="checkbox" /> Calibrador</label>
              <button className="icon-button add-button" title="Adicionar grupo"><Plus size={16} /></button>
            </form>}
          </article>)}</div>}
      </section>
      {canWrite && <section className="panel form-panel">
        <div className="panel-header"><div><span className="eyebrow">NOVO REGISTRO</span><h3>Criar projeto</h3></div><div className="soft-icon"><Plus size={17} /></div></div>
        <p className="form-intro">Cada projeto inicia com um grupo calibrador, que será usado como referência nos cálculos ΔΔCt.</p>
        <form className="form-stack" onSubmit={onCreate}>
          <Field label="Nome do projeto" name="title" placeholder="Ex.: Expressão gênica em..." required />
          <Field label="Descrição" name="description" placeholder="Objetivo ou contexto do estudo" />
          <Field label="Grupo calibrador inicial" name="calibratorName" placeholder="Controle" required />
          <button className="button primary" disabled={busy}><Plus size={16} /> Criar projeto</button>
        </form>
      </section>}
    </div>
  );
}

function SamplesPage({ projects, samples, selectedProject, setSelectedProject, project, onCreate, canWrite, busy }: {
  projects: Project[]; samples: Sample[]; selectedProject: string; setSelectedProject: (id: string) => void;
  project?: Project; onCreate: (event: FormEvent<HTMLFormElement>) => void; canWrite: boolean; busy: boolean;
}) {
  const [selectedGroup, setSelectedGroup] = useState("");
  const groupId = project?.groups.some((group) => group.id === selectedGroup) ? selectedGroup : project?.groups[0]?.id ?? "";
  return <div className="two-column data-layout">
    <section className="panel data-panel">
      <div className="panel-header"><div><span className="eyebrow">RASTREABILIDADE</span><h3>Amostras cadastradas</h3></div><span className="pill">{samples.length} amostras</span></div>
      <div className="filter-line"><SelectField label="Filtrar por projeto" value={selectedProject} onChange={setSelectedProject} required={false}><option value="">Todos os projetos</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</SelectField></div>
      {!samples.length ? <EmptyState title="Nenhuma amostra encontrada" text="Cadastre amostras e vincule-as a grupos experimentais." /> : <div className="table-scroll"><table><thead><tr><th>Código</th><th>Projeto / grupo</th><th>Origem</th><th>Material</th></tr></thead><tbody>{samples.map((sample) => <tr key={sample.id}><td><strong>{sample.code}</strong></td><td>{sample.project.title}<small className="cell-sub">{sample.group.name}{sample.group.isCalibrator && " · Calibrador"}</small></td><td>{sample.origin || "—"}</td><td>{sample.material || "—"}</td></tr>)}</tbody></table></div>}
    </section>
    {canWrite && <section className="panel form-panel">
      <div className="panel-header"><div><span className="eyebrow">NOVO REGISTRO</span><h3>Cadastrar amostra</h3></div><div className="soft-icon blue"><Users size={17} /></div></div>
      <form className="form-stack" onSubmit={onCreate}>
        <SelectField label="Projeto" name="projectId" value={selectedProject} onChange={(value) => { setSelectedProject(value); setSelectedGroup(""); }}><option value="" disabled>Selecione um projeto</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</SelectField>
        <SelectField label="Grupo experimental" name="groupId" value={groupId} onChange={setSelectedGroup}><option value="" disabled>Selecione um grupo</option>{project?.groups.map((group) => <option key={group.id} value={group.id}>{group.name}{group.isCalibrator ? " · Calibrador" : ""}</option>)}</SelectField>
        <Field label="Código da amostra" name="code" placeholder="Ex.: AM-001" required />
        <Field label="Origem" name="origin" placeholder="Tecido, cultura, organismo..." />
        <div className="field-row"><Field label="Material" name="material" placeholder="RNA, DNA, tecido..." /><Field label="Data de coleta" name="collectedAt" type="date" /></div>
        <Field label="Observações" name="notes" placeholder="Metadados e condições experimentais" />
        <button className="button primary" disabled={busy || !projects.length}><Plus size={16} /> Salvar amostra</button>
      </form>
    </section>}
  </div>;
}

function GenesPage({ genes, onCreate, canWrite, busy }: {
  genes: Gene[]; onCreate: (event: FormEvent<HTMLFormElement>) => void; canWrite: boolean; busy: boolean;
}) {
  const [geneType, setGeneType] = useState("TARGET");
  return <div className="two-column data-layout">
    <section className="panel data-panel">
      <div className="panel-header"><div><span className="eyebrow">CATÁLOGO DE ENSAIOS</span><h3>Genes cadastrados</h3></div><span className="pill">{genes.length} genes</span></div>
      {!genes.length ? <EmptyState title="Catálogo vazio" text="Cadastre genes-alvo e genes de referência antes de importar leituras Ct." /> :
        <div className="gene-list">{genes.map((gene) => <div className="gene-row" key={gene.id}><div className={`gene-symbol ${gene.type === "REFERENCE" ? "ref" : ""}`}><Dna size={16} /></div><div><strong>{gene.symbol}</strong><small>{gene.name || "Sem descrição"}</small></div><span className={`gene-type ${gene.type.toLowerCase()}`}>{gene.type === "REFERENCE" ? "REFERÊNCIA" : "ALVO"}</span></div>)}</div>}
    </section>
    {canWrite && <section className="panel form-panel">
      <div className="panel-header"><div><span className="eyebrow">NOVO REGISTRO</span><h3>Adicionar gene</h3></div><div className="soft-icon violet"><Dna size={17} /></div></div>
      <p className="form-intro">O gene de referência endógeno é usado para normalizar os valores de Ct de cada amostra.</p>
      <form className="form-stack" onSubmit={onCreate}>
        <Field label="Símbolo do gene" name="symbol" placeholder="Ex.: GAPDH" required />
        <Field label="Nome ou descrição" name="name" placeholder="Glyceraldehyde-3-phosphate..." />
        <SelectField label="Classificação" name="type" value={geneType} onChange={setGeneType}><option value="TARGET">Gene-alvo</option><option value="REFERENCE">Referência endógena</option></SelectField>
        <button className="button primary" disabled={busy}><Plus size={16} /> Cadastrar gene</button>
      </form>
    </section>}
  </div>;
}

function AssaysPage({ projects, project, selectedProject, setSelectedProject, samples, referenceGenes, targetGenes, onCreate, canWrite, busy }: {
  projects: Project[]; project?: Project; selectedProject: string; setSelectedProject: (id: string) => void;
  samples: Sample[]; referenceGenes: Gene[]; targetGenes: Gene[];
  onCreate: (event: FormEvent<HTMLFormElement>) => void; canWrite: boolean; busy: boolean;
}) {
  const [referenceGeneId, setReferenceGeneId] = useState("");
  const template = ["sampleCode,geneSymbol,replicate,ct", ...samples.slice(0, 1).flatMap((sample) =>
    [...targetGenes.slice(0, 1), ...referenceGenes.slice(0, 1)].flatMap((gene) =>
      [1, 2, 3].map((replicate) => `${sample.code},${gene.symbol},${replicate},${replicate === 1 ? "23.5" : "23.6"}`),
    ),
  )].join("\n");
  const [csv, setCsv] = useState("");
  return <div className="two-column data-layout assay-layout">
    <section className="panel form-panel assay-form">
      <div className="panel-header"><div><span className="eyebrow">ANÁLISE DE EXPRESSÃO</span><h3>Novo ensaio RT-qPCR</h3></div><div className="soft-icon violet"><FlaskConical size={17} /></div></div>
      <div className="calculation-callout"><span className="callout-eq">2<sup>-ΔΔCt</sup></span><span><strong>Método de quantificação relativa</strong><small>Replicatas → ΔCt → ΔΔCt → Fold Change</small></span></div>
      {canWrite ? <form className="form-stack" onSubmit={onCreate}>
        <SelectField label="Projeto" value={selectedProject} onChange={(value) => { setSelectedProject(value); setCsv(""); }}><option value="" disabled>Selecione um projeto</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</SelectField>
        <Field label="Nome do ensaio" name="name" placeholder="Ex.: Expressão após tratamento" required />
        <Field label="Equipamento / plataforma" name="equipment" placeholder="Opcional" />
        <SelectField label="Gene de referência" name="referenceGeneId" value={referenceGeneId} onChange={setReferenceGeneId}><option value="" disabled>Selecione o gene normalizador</option>{referenceGenes.map((gene) => <option key={gene.id} value={gene.id}>{gene.symbol}</option>)}</SelectField>
        <div className="csv-label"><label htmlFor="csv-input">Leituras de Ct (CSV)</label><button type="button" className="text-button" onClick={() => setCsv(template)}>Inserir modelo</button></div>
        <textarea id="csv-input" name="csv" value={csv} onChange={(event) => setCsv(event.target.value)} rows={8} required spellCheck={false} placeholder={"sampleCode,geneSymbol,replicate,ct\nAM-001,GENE1,1,24.3\nAM-001,GAPDH,1,19.1"} />
        <p className="field-hint">Uma leitura por linha. Use <code>Undetermined</code> ou deixe Ct vazio para leituras não detectadas. Amostras e genes devem estar cadastrados.</p>
        <button className="button primary" disabled={busy || !samples.length || !referenceGenes.length}><Activity size={16} /> Calcular e salvar resultados</button>
      </form> : <Notice kind="warning">Seu perfil tem acesso somente para consulta.</Notice>}
    </section>
    <aside className="panel guide-panel">
      <div className="panel-header"><div><span className="eyebrow">ANTES DE CALCULAR</span><h3>Checklist do ensaio</h3></div><div className="soft-icon amber"><CircleHelp size={17} /></div></div>
      <div className="check-list">
        <CheckItem ok={!!project} title="Projeto selecionado" text={project?.title ?? "Escolha o projeto do ensaio"} />
        <CheckItem ok={!!project?.groups.some((group) => group.isCalibrator)} title="Grupo calibrador" text={project?.groups.find((group) => group.isCalibrator)?.name ?? "Defina um grupo controle"} />
        <CheckItem ok={samples.length > 0} title="Amostras vinculadas" text={`${samples.length} amostras neste projeto`} />
        <CheckItem ok={referenceGenes.length > 0} title="Gene de referência" text={referenceGenes.map((gene) => gene.symbol).join(", ") || "Cadastre um gene referência"} />
        <CheckItem ok={targetGenes.length > 0} title="Genes-alvo" text={targetGenes.map((gene) => gene.symbol).join(", ") || "Cadastre ao menos um gene-alvo"} />
      </div>
      <div className="method-note"><strong>Nota metodológica</strong><p>O cálculo verifica consistência matemática dos valores informados. A validade biológica depende da qualidade do ensaio, da eficiência dos primers e da estabilidade do gene normalizador.</p></div>
    </aside>
  </div>;
}

function CheckItem({ ok, title, text }: { ok: boolean; title: string; text: string }) {
  return <div className="check-item"><div className={`check-circle ${ok ? "ok" : ""}`}>{ok ? <Check size={13} /> : <span>·</span>}</div><div><strong>{title}</strong><small>{text}</small></div></div>;
}

function FilesPage({ projects, selectedProject, setSelectedProject, samples, files, onUpload, canWrite, busy }: {
  projects: Project[]; selectedProject: string; setSelectedProject: (id: string) => void;
  samples: Sample[]; files: SequencingFile[]; onUpload: (event: FormEvent<HTMLFormElement>) => void; canWrite: boolean; busy: boolean;
}) {
  const [selectedSample, setSelectedSample] = useState("");
  return <div className="two-column data-layout">
    <section className="panel data-panel">
      <div className="panel-header"><div><span className="eyebrow">REPOSITÓRIO VINCULADO</span><h3>Arquivos de sequenciamento</h3></div><span className="pill">{files.length} arquivos</span></div>
      {files.length === 0 ? <EmptyState title="Nenhum arquivo armazenado" text="Envie arquivos FASTA, FASTQ ou relatórios de qualidade vinculados às amostras." /> :
        <div className="file-list">{files.map((file) => <div className="file-row" key={file.id}>
          <div className="file-icon"><FileSpreadsheet size={18} /></div><div className="file-info"><strong>{file.originalName}</strong><span>{file.project.title} · {file.sample.code} · {file.format}</span></div>
          <div className="file-meta"><span>{formatBytes(Number(file.sizeBytes))}</span><small>{file.platform || "Plataforma não informada"}</small></div>
          <button className="icon-button" title="Baixar arquivo" onClick={() => void download(`/sequencing-files/${file.id}/download`, file.originalName)}><ArrowDownToLine size={16} /></button>
        </div>)}</div>}
    </section>
    {canWrite && <section className="panel form-panel">
      <div className="panel-header"><div><span className="eyebrow">UPLOAD NGS</span><h3>Adicionar arquivo</h3></div><div className="soft-icon amber"><Files size={17} /></div></div>
      <p className="form-intro">Arquivos são armazenados separadamente do banco e vinculados à amostra por metadados.</p>
      <form className="form-stack" onSubmit={onUpload}>
        <SelectField label="Projeto" name="projectId" value={selectedProject} onChange={(value) => { setSelectedProject(value); setSelectedSample(""); }}><option value="" disabled>Selecione um projeto</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</SelectField>
        <SelectField label="Amostra vinculada" name="sampleId" value={selectedSample} onChange={setSelectedSample}><option value="" disabled>Selecione uma amostra</option>{samples.map((sample) => <option key={sample.id} value={sample.id}>{sample.code}</option>)}</SelectField>
        <Field label="Plataforma NGS" name="platform" placeholder="Ex.: Illumina MiSeq" />
        <Field label="Identificador da corrida" name="runIdentifier" placeholder="Ex.: RUN-2026-01" />
        <label className="upload-zone"><Files size={21} /><strong>Escolha um arquivo para enviar</strong><span>FASTA, FASTQ ou QC em texto · até 100 MB</span><input type="file" name="file" accept=".fasta,.fa,.fastq,.fq,.qc,.txt,.gz" required /></label>
        <button className="button primary" disabled={busy || !selectedSample}><ArrowDownToLine size={16} /> Enviar e vincular</button>
      </form>
    </section>}
  </div>;
}

function ResultsPage({ projects, selectedProject, setSelectedProject, genes, selectedGene, setSelectedGene,
  samples, selectedGroup, setSelectedGroup, selectedSample, setSelectedSample, results, onDownload }: {
  projects: Project[]; selectedProject: string; setSelectedProject: (id: string) => void;
  genes: Gene[]; selectedGene: string; setSelectedGene: (id: string) => void;
  samples: Sample[]; selectedGroup: string; setSelectedGroup: (id: string) => void;
  selectedSample: string; setSelectedSample: (id: string) => void;
  results: Result[]; onDownload: (format: "xlsx" | "pdf") => void;
}) {
  const visibleSamples = selectedProject
    ? samples.filter((sample) => sample.projectId === selectedProject)
    : samples;
  const visibleGroups = [...new Map(visibleSamples.map((sample) => [sample.group.id, sample.group])).values()];
  return <div className="panel results-panel">
    <div className="panel-header result-head"><div><span className="eyebrow">EXPRESSÃO RELATIVA</span><h3>Resultados calculados</h3><p>Valores de ΔCt, ΔΔCt e Fold Change com linhagem experimental completa.</p></div>
      <div className="export-actions"><button className="button secondary" onClick={() => onDownload("xlsx")}><FileSpreadsheet size={15} /> XLSX</button><button className="button secondary" onClick={() => onDownload("pdf")}><ArrowDownToLine size={15} /> PDF</button></div>
    </div>
    <div className="filters-row">
      <SelectField label="Projeto" value={selectedProject} onChange={setSelectedProject}><option value="">Todos os projetos</option>{projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</SelectField>
      <SelectField label="Grupo" value={selectedGroup} onChange={setSelectedGroup} required={false}><option value="">Todos os grupos</option>{visibleGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</SelectField>
      <SelectField label="Amostra" value={selectedSample} onChange={setSelectedSample} required={false}><option value="">Todas as amostras</option>{visibleSamples.map((sample) => <option key={sample.id} value={sample.id}>{sample.code}</option>)}</SelectField>
      <SelectField label="Gene-alvo" value={selectedGene} onChange={setSelectedGene} required={false}><option value="">Todos os genes</option>{genes.map((gene) => <option key={gene.id} value={gene.id}>{gene.symbol}</option>)}</SelectField>
      <span className="result-count">{results.length} resultados</span>
    </div>
    {!!results.length && <div className="expression-chart">
      <div className="chart-heading"><div><strong>Perfil de expressão relativa</strong><span>Fold Change por amostra · linha de base = 1</span></div><span className="chart-legend"><i /> Fold Change</span></div>
      <div className="chart-canvas"><ResponsiveContainer width="100%" height="100%">
        <BarChart data={results.slice(0, 20).map((row) => ({ amostra: row.sample.code, foldChange: Number(row.foldChange.toPrecision(5)), grupo: row.sample.group.name }))} margin={{ top: 10, right: 12, left: 0, bottom: 3 }}>
          <CartesianGrid stroke="#e9efec" vertical={false} />
          <XAxis dataKey="amostra" axisLine={false} tickLine={false} tick={{ fill: "#82918d", fontSize: 11 }} />
          <YAxis axisLine={false} tickLine={false} tick={{ fill: "#82918d", fontSize: 11 }} width={40} />
          <Tooltip formatter={(value) => [`${Number(value).toPrecision(4)}×`, "Fold Change"]} labelFormatter={(label) => `Amostra ${label}`} />
          <ReferenceLine y={1} stroke="#8aa59b" strokeDasharray="4 4" />
          <Bar dataKey="foldChange" fill="#287767" radius={[4, 4, 0, 0]} maxBarSize={40} />
        </BarChart>
      </ResponsiveContainer></div>
    </div>}
    {!results.length ? <EmptyState title="Sem resultados para exibir" text="Calcule um ensaio RT-qPCR ou ajuste os filtros de projeto e gene." /> : <ResultTable rows={results} />}
    <div className="formula-footer"><span className="formula-mini">ΔCt = Ct<sub>alvo</sub> − Ct<sub>ref</sub></span><span className="formula-mini">ΔΔCt = ΔCt<sub>amostra</sub> − média ΔCt<sub>calibrador</sub></span><span className="formula-mini">Fold Change = 2<sup>−ΔΔCt</sup></span></div>
  </div>;
}

function ResultTable({ rows }: { rows: Result[] }) {
  return <div className="table-scroll"><table><thead><tr><th>Amostra / grupo</th><th>Gene</th><th>Ensaio</th><th>Ct alvo / ref.</th><th>ΔCt</th><th>ΔΔCt</th><th>Fold Change</th><th>Status</th></tr></thead><tbody>
    {rows.map((row) => <tr key={row.id}><td><strong>{row.sample.code}</strong><small className="cell-sub">{row.sample.group.name}{row.sample.group.isCalibrator && " · Controle"}</small></td><td><span className="gene-tag">{row.targetGene.symbol}</span></td><td>{row.assay.name}</td><td>{row.targetMeanCt.toFixed(2)} / {row.referenceMeanCt.toFixed(2)}</td><td>{row.deltaCt.toFixed(3)}</td><td>{row.deltaDeltaCt.toFixed(3)}</td><td><strong className={row.foldChange >= 1 ? "up-value" : "down-value"}>{row.foldChange.toPrecision(4)}×</strong></td><td>{row.warning ? <span className="status-warning" title={row.warning}><TriangleAlert size={14} /> Aviso</span> : <span className="status-ok"><Check size={14} /> OK</span>}</td></tr>)}
  </tbody></table></div>;
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default App;
