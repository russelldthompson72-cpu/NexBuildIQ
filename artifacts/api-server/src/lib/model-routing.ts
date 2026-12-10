export const TASK_CATEGORIES = [
  "software-architecture",
  "complex-reasoning",
  "code-generation",
  "frontend-design",
  "backend-development",
  "debugging",
  "code-review",
  "database-development",
  "simple-modifications",
] as const;
export type TaskCategory = typeof TASK_CATEGORIES[number];
export type RoutableModel = {
  name: string;
  size: number;
  parameterSize: string;
  capabilities: string[];
  family?: string;
  quantization?: string;
};
export type ModelRoutingSettings = {
  model: string;
  modelRouting?: "manual" | "automatic";
  modelAssignments?: Partial<Record<TaskCategory, string>>;
};
export type ModelRoute = { category: TaskCategory; model: string; reason: string; alternatives: string[] };

const categoryMatchers: Record<TaskCategory, RegExp[]> = {
  "software-architecture": [/\barchitect(?:ure)?\b/, /\bsystem design\b/, /\bscalable\b/, /\bplan\b/],
  "complex-reasoning": [/\bcomplex\b/, /\bmultiple (?:features|steps|files|requirements)\b/, /\btrade[- ]?offs?\b/, /\bcompare (?:approaches|options)\b/, /\b(?:explain|analy[sz]e|describe|understand|investigate)\b/],
  "code-generation": [/\bimplement\b/, /\bbuild\b/, /\bcreate\b/, /\badd\b/],
  "frontend-design": [/\bfront[- ]end\b/, /\b(?:ui|ux|css|layout|responsive|visual|interface|styling)\b/],
  "backend-development": [/\bback[- ]end\b/, /\b(?:api|server|endpoint|route|authentication)\b/],
  debugging: [/\bdebug\b/, /\b(?:bug|error|exception|crash|broken|fails?|repair|fix)\b/],
  "code-review": [/\breview\b/, /\baudit\b/, /\bsecurity issue\b/],
  "database-development": [/\b(?:database|sqlite|sql|schema|migration|query|table)\b/],
  "simple-modifications": [/\b(?:rename|typo|small change|simple change|one-line|minor edit)\b/],
};

export function classifyTask(mode: string, request: string): TaskCategory {
  if (mode === "debug") return "debugging";
  if (mode === "review") return "code-review";
  if (mode === "design") return "frontend-design";
  const normalized = request.toLocaleLowerCase();
  for (const category of ["database-development", "debugging", "code-review", "frontend-design", "backend-development", "software-architecture", "complex-reasoning", "simple-modifications"] as const) {
    if (categoryMatchers[category].some(pattern => pattern.test(normalized))) return category;
  }
  if (mode === "plan") return "software-architecture";
  return "code-generation";
}

function parameterBillions(model: RoutableModel): number {
  const match = model.parameterSize.match(/(\d+(?:\.\d+)?)\s*[bB]/);
  if (match) return Number(match[1]);
  const nameMatch = model.name.match(/(?:^|[-_:])(\d+(?:\.\d+)?)[bB](?:[-_:]|$)/);
  return nameMatch ? Number(nameMatch[1]) : 0;
}

function scoreModel(model: RoutableModel, category: TaskCategory, freeMemory: number, qualityScore = 0): number {
  const descriptor = `${model.name} ${model.family ?? ""} ${model.capabilities.join(" ")}`.toLocaleLowerCase();
  const sizeB = parameterBillions(model);
  let score = 0;
  if (/\bcoder\b|code/.test(descriptor)) score += 30;
  if (model.capabilities.includes("tools")) score += 15;
  if (model.capabilities.includes("vision") && category === "frontend-design") score += 30;
  if (["software-architecture", "complex-reasoning", "code-review"].includes(category)) {
    score += sizeB >= 7 ? 15 : sizeB > 0 ? -4 : 0;
    if (/reason|instruct|think/.test(descriptor)) score += 12;
  } else if (category === "simple-modifications") {
    score += sizeB > 0 && sizeB <= 3 ? 24 : sizeB > 3 && sizeB <= 7 ? 10 : sizeB > 14 ? -10 : 0;
  } else if (sizeB >= 3 && sizeB <= 14) score += 8;
  if (model.size > 0 && freeMemory > 0) {
    if (model.size <= freeMemory * 0.6) score += 18;
    else if (model.size > freeMemory * 0.85) score -= 70;
    else score += 4;
  }
  return score + Math.max(-12, Math.min(12, qualityScore));
}

export function routeModel(input: {
  category: TaskCategory;
  models: RoutableModel[];
  settings?: ModelRoutingSettings;
  freeMemory?: number;
  requestedModel?: string;
  qualityScores?: Record<string, number>;
}): ModelRoute | null {
  if (!input.models.length) return null;
  const byName = new Map(input.models.map(model => [model.name, model]));
  const assigned = input.settings?.modelAssignments?.[input.category];
  const requested = input.requestedModel && input.requestedModel !== "auto" ? input.requestedModel : "";
  if (requested && byName.has(requested)) {
    return { category: input.category, model: requested, reason: "Manually selected for this request.", alternatives: input.models.filter(model => model.name !== requested).slice(0, 3).map(model => model.name) };
  }
  if (assigned && byName.has(assigned)) {
    const model = byName.get(assigned)!;
    const memoryNote = model.size > 0 && input.freeMemory && model.size > input.freeMemory * 0.85
      ? " The model file is large relative to currently free RAM; actual fit depends on quantization, context and GPU memory."
      : "";
    return { category: input.category, model: assigned, reason: `Saved task assignment for ${input.category}.${memoryNote}`, alternatives: input.models.filter(item => item.name !== assigned).slice(0, 3).map(item => item.name) };
  }
  const ranked = [...input.models].sort((left, right) =>
    scoreModel(right, input.category, input.freeMemory ?? 0, input.qualityScores?.[right.name]) - scoreModel(left, input.category, input.freeMemory ?? 0, input.qualityScores?.[left.name]) ||
    parameterBillions(right) - parameterBillions(left) || left.name.localeCompare(right.name));
  const best = ranked[0]!;
  const missingAssignment = assigned ? ` The saved assignment "${assigned}" is not installed, so automatic routing chose this available model.` : "";
  const memoryNote = best.size > 0 && input.freeMemory && best.size > input.freeMemory * 0.85
    ? " It exceeds the conservative free-RAM estimate; verify actual model fit on this computer."
    : "";
  return {
    category: input.category,
    model: best.name,
    reason: `Selected for ${input.category} using installed-model capabilities, model family, size and current free RAM${input.qualityScores?.[best.name] === undefined ? "" : ", with a modest owner-rated benchmark adjustment"}.${missingAssignment}${memoryNote}`,
    alternatives: ranked.slice(1, 4).map(model => model.name),
  };
}

export function getTaskRecommendations(models: RoutableModel[], freeMemory: number, settings?: ModelRoutingSettings, qualityScores?: Partial<Record<TaskCategory, Record<string, number>>>) {
  return TASK_CATEGORIES.flatMap(category => {
    const route = routeModel({ category, models, settings, freeMemory, qualityScores: qualityScores?.[category] });
    return route ? [{ category, model: route.model, reason: route.reason }] : [];
  });
}
