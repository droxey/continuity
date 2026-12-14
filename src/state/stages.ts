export const stages = ["Import", "Validation", "Privacy", "Extraction", "Package"] as const;

export function availableStage(
  report: {blocked:boolean} | null, validationReviewed:boolean, extracted:boolean, previewed:boolean
):number {
  if (!report) return 0;
  if (report.blocked || !validationReviewed) return 1;
  if (!extracted) return 2;
  return previewed ? 4 : 3;
}
