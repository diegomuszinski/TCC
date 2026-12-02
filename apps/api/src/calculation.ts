export type CtInput = {
  sampleId: string;
  geneId: string;
  replicate: number;
  ct: number | null;
};

export type SampleInput = { id: string; groupId: string };
export type ExpressionOutput = {
  sampleId: string;
  targetGeneId: string;
  targetMeanCt: number;
  referenceMeanCt: number;
  targetStdDev: number;
  referenceStdDev: number;
  deltaCt: number;
  deltaDeltaCt: number;
  foldChange: number;
  warning: string | null;
};

type CalculationInput = {
  samples: SampleInput[];
  readings: CtInput[];
  targetGeneIds: string[];
  referenceGeneId: string;
  calibratorGroupIds: string[];
};

function summarize(values: number[]) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.length < 2
    ? 0
    : values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return { mean, standardDeviation: Math.sqrt(variance) };
}

export function calculateExpression(input: CalculationInput): {
  results: ExpressionOutput[];
  warnings: string[];
} {
  if (!input.referenceGeneId) throw new Error("Selecione um gene de referência endógeno.");
  if (input.targetGeneIds.length === 0) throw new Error("Informe ao menos um gene-alvo.");
  if (input.calibratorGroupIds.length === 0) throw new Error("O projeto precisa ter um grupo calibrador.");

  const sampleById = new Map(input.samples.map((sample) => [sample.id, sample]));
  const grouped = new Map<string, number[]>();
  const warnings: string[] = [];

  for (const reading of input.readings) {
    if (!sampleById.has(reading.sampleId)) throw new Error("Uma leitura referencia uma amostra inexistente.");
    if (!Number.isInteger(reading.replicate) || reading.replicate < 1) {
      throw new Error("O número da replicata deve ser um inteiro positivo.");
    }
    if (reading.ct !== null && (!Number.isFinite(reading.ct) || reading.ct < 0 || reading.ct > 60)) {
      throw new Error("Valores Ct devem ser numéricos e estar entre 0 e 60.");
    }
    const key = `${reading.sampleId}\u0000${reading.geneId}`;
    const values = grouped.get(key) ?? [];
    if (reading.ct !== null) values.push(reading.ct);
    grouped.set(key, values);
  }

  const summaries = new Map<string, ReturnType<typeof summarize>>();
  for (const [key, values] of grouped) {
    if (values.length > 0) summaries.set(key, summarize(values));
    else warnings.push(`Leituras indeterminadas para ${key.replace("\u0000", " / ")}.`);
  }

  const deltaCtBySampleTarget = new Map<string, number>();
  const partialResults: Array<Omit<ExpressionOutput, "deltaDeltaCt" | "foldChange">> = [];
  for (const sample of input.samples) {
    for (const targetGeneId of input.targetGeneIds) {
      const target = summaries.get(`${sample.id}\u0000${targetGeneId}`);
      const reference = summaries.get(`${sample.id}\u0000${input.referenceGeneId}`);
      if (!target || !reference) {
        warnings.push(`Dados Ct válidos ausentes para amostra ${sample.id}, gene ${targetGeneId}; resultado ignorado.`);
        continue;
      }

      const deltaCt = target.mean - reference.mean;
      const key = `${sample.id}\u0000${targetGeneId}`;
      deltaCtBySampleTarget.set(key, deltaCt);
      const highDispersion = target.standardDeviation > 0.5 || reference.standardDeviation > 0.5;
      const warning = highDispersion
        ? "Desvio-padrão de replicatas acima de 0,5 ciclo."
        : null;
      if (warning) warnings.push(`Amostra ${sample.id}, gene ${targetGeneId}: ${warning}`);
      partialResults.push({
        sampleId: sample.id,
        targetGeneId,
        targetMeanCt: target.mean,
        referenceMeanCt: reference.mean,
        targetStdDev: target.standardDeviation,
        referenceStdDev: reference.standardDeviation,
        deltaCt,
        warning,
      });
    }
  }

  const results: ExpressionOutput[] = [];
  for (const targetGeneId of input.targetGeneIds) {
    const calibratorDeltas = input.samples
      .filter((sample) => input.calibratorGroupIds.includes(sample.groupId))
      .map((sample) => deltaCtBySampleTarget.get(`${sample.id}\u0000${targetGeneId}`))
      .filter((value): value is number => value !== undefined);
    if (calibratorDeltas.length === 0) {
      throw new Error(`Não há leituras válidas para o gene ${targetGeneId} no grupo calibrador.`);
    }
    const calibratorMean = calibratorDeltas.reduce((sum, value) => sum + value, 0) / calibratorDeltas.length;
    for (const result of partialResults.filter((item) => item.targetGeneId === targetGeneId)) {
      const deltaDeltaCt = result.deltaCt - calibratorMean;
      results.push({ ...result, deltaDeltaCt, foldChange: 2 ** -deltaDeltaCt });
    }
  }

  if (results.length === 0) throw new Error("Não há combinações de leituras válidas para calcular.");
  return { results, warnings: [...new Set(warnings)] };
}
