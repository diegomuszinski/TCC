import { describe, expect, it } from "vitest";
import { calculateExpression } from "./calculation.js";

const samples = [
  { id: "control-1", groupId: "control" },
  { id: "treated-1", groupId: "treated" },
];

describe("calculateExpression", () => {
  it("calculates replicate means, delta Ct, delta delta Ct and fold change", () => {
    const result = calculateExpression({
      samples,
      targetGeneIds: ["target"],
      referenceGeneId: "ref",
      calibratorGroupIds: ["control"],
      readings: [
        { sampleId: "control-1", geneId: "target", replicate: 1, ct: 25 },
        { sampleId: "control-1", geneId: "target", replicate: 2, ct: 25 },
        { sampleId: "control-1", geneId: "ref", replicate: 1, ct: 20 },
        { sampleId: "control-1", geneId: "ref", replicate: 2, ct: 20 },
        { sampleId: "treated-1", geneId: "target", replicate: 1, ct: 22 },
        { sampleId: "treated-1", geneId: "ref", replicate: 1, ct: 20 },
      ],
    });

    expect(result.results.find((row) => row.sampleId === "treated-1")).toMatchObject({
      targetMeanCt: 22,
      referenceMeanCt: 20,
      deltaCt: 2,
      deltaDeltaCt: -3,
      foldChange: 8,
    });
  });

  it("skips missing values and flags high replicate dispersion", () => {
    const result = calculateExpression({
      samples: [samples[0]],
      targetGeneIds: ["target"],
      referenceGeneId: "ref",
      calibratorGroupIds: ["control"],
      readings: [
        { sampleId: "control-1", geneId: "target", replicate: 1, ct: 20 },
        { sampleId: "control-1", geneId: "target", replicate: 2, ct: 22 },
        { sampleId: "control-1", geneId: "target", replicate: 3, ct: null },
        { sampleId: "control-1", geneId: "ref", replicate: 1, ct: 18 },
      ],
    });

    expect(result.results[0].warning).toContain("0,5");
    expect(result.warnings.some((warning) => warning.includes("indeterminadas"))).toBe(true);
  });

  it("rejects calculations without a calibrator", () => {
    expect(() => calculateExpression({
      samples,
      targetGeneIds: ["target"],
      referenceGeneId: "ref",
      calibratorGroupIds: [],
      readings: [],
    })).toThrow("grupo calibrador");
  });
});
