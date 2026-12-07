import { z } from 'zod';

export const SALES_ANALYSIS_VERSION = 4;

export const SALES_RUBRIC = [
  { id: 'process', label: 'Process', weight: 60, criteria: ['Discovery / Rapport', 'Inspection / Findings', 'Company Story', 'Agenda (Script)', 'CVV', 'Product Demo', 'PTA', 'ETS'] },
  { id: 'skills', label: 'Skills', weight: 30, criteria: ['Discovery Quality', 'Objection Management', 'Conversation Control & Flow', 'Customer Awareness & Adaptability', 'Agenda & Frame Control', 'Value Framing (Cost vs Value)', 'Urgency Creation', 'Competitive Differentiation', 'Building Rapport', 'Feature to Customer Needs Alignment', 'Closing', 'Demonstrate Expertise', 'Strategic Storytelling', 'Question and Conversation Flow Management', 'Adaptive Selling Behavior'] },
  { id: 'communication', label: 'Communication', weight: 10, criteria: ['Pacing', 'Speaker Share', 'Filler Words Spoken'] },
];
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
export const AUDIO_FORMATS = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg' };
export const createRecordingSchema = z.object({
  scriptId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  repId: z.string().regex(/^\d+$/).optional(),
  team: z.string().trim().max(100).default(''),
  customerName: z.string().trim().max(200).default(''),
  conversationType: z.enum(['in-person', 'phone', 'video']).default('in-person'),
  recordedAt: z.iso.datetime({ offset: true }),
  transcript: z.string().trim().max(150000).default(''),
  consentConfirmed: z.literal(true),
});
export const patchRecordingSchema = z.object({
  scriptId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  team: z.string().trim().max(100).optional(),
  customerName: z.string().trim().max(200).optional(),
  outcome: z.enum(['unknown', 'won', 'lost', 'follow-up']).optional(),
  transcript: z.string().trim().min(1).max(150000).optional(),
  completedFollowUps: z.array(z.number().int().min(0).max(19)).max(20).optional(),
}).strict();
export const createPlaylistSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).default(''),
});
export const addPlaylistRecordingSchema = z.object({ recordingId: z.uuid() }).strict();
export const createSalesCommentSchema = z.object({
  recordingId: z.uuid(), body: z.string().trim().min(1).max(3000),
  startSeconds: z.number().min(0).max(86400).nullable().default(null),
}).strict();
const evidenceSchema = z.object({ text: z.string().trim().min(1).max(1500), quote: z.string().trim().min(1).max(600), startSeconds: z.number().min(0).nullable() });
export const analysisSchema = z.object({
  homeownerSentiment: z.object({ label: z.enum(['positive', 'neutral', 'concerned', 'mixed']), quote: z.string().trim().min(8).max(600) }).nullable().optional(),
  summary: z.array(evidenceSchema).min(1).max(8),
  strengths: z.array(evidenceSchema).max(5),
  growthAreas: z.array(evidenceSchema).max(5),
  objections: z.array(evidenceSchema).max(10),
  nextSteps: z.array(evidenceSchema).max(20),
  criteria: z.array(z.object({ category: z.enum(['process', 'skills', 'communication']), name: z.string(), score: z.number().min(0).max(100).nullable(), rationale: z.string().max(1500), quote: z.string().max(600), startSeconds: z.number().min(0).nullable() })).max(30),
});

const normalized = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
export function validateAnalysis(value, transcript, segments = [], script = null, { requireCoaching = false } = {}) {
  const parsed = analysisSchema.parse(value);
  const source = normalized(transcript);
  const validQuote = quote => normalized(quote).length >= 8 && source.includes(normalized(quote));
  const locate = quote => {
    const segment = segments.find(item => normalized(item.text).includes(normalized(quote)));
    return segment && Number.isFinite(segment.startSeconds) ? segment.startSeconds : null;
  };
  // Never trust model-generated timestamps or quotes. Only link verified source segments.
  for (const key of ['summary', 'strengths', 'growthAreas', 'objections', 'nextSteps']) {
    parsed[key] = parsed[key].filter(item => validQuote(item.quote)).map(item => ({ ...item, startSeconds: locate(item.quote) }));
  }
  // Keep a usable, auditable result when the provider slightly paraphrases all
  // summary citations. The fallback quote is copied from the saved transcript;
  // no provider-generated quote or timestamp is trusted.
  if (!parsed.summary.length && source.length >= 8) {
    const excerpt = String(transcript || '').replace(/\s+/g, ' ').trim().slice(0, 600);
    parsed.summary = [{
      text: 'Conversation evidence captured for coaching review.',
      quote: excerpt,
      startSeconds: locate(excerpt),
    }];
  }
  if (!parsed.summary.length) throw new Error('Analysis did not include verifiable transcript evidence.');
  parsed.criteria = SALES_RUBRIC.flatMap(category => category.criteria.map(name => {
    const item = parsed.criteria.find(candidate => candidate.category === category.id && candidate.name === name);
    // Text-only transcripts cannot establish pacing or speaker share reliably.
    if (!item || category.id === 'communication' || !validQuote(item.quote)) return { category: category.id, name, score: null, rationale: category.id === 'communication' ? 'Not scored: reliable speaker timing is required.' : 'Insufficient transcript evidence.', quote: '', startSeconds: null };
    return { ...item, startSeconds: locate(item.quote) };
  }));
  if (parsed.homeownerSentiment && !validQuote(parsed.homeownerSentiment.quote)) parsed.homeownerSentiment = null;
  const objectionReview = z.array(z.object({
    customerQuote: z.string().min(8).max(600), responseQuote: z.string().max(600),
    score: z.number().min(0).max(100).nullable(), rationale: z.string().min(1).max(1500),
    suggestion: z.string().max(1500), outcome: z.enum(['resolved', 'unresolved', 'unclear']), resolutionQuote: z.string().max(600).default(''),
  })).max(20).parse(value.objectionReview || []).filter(item => validQuote(item.customerQuote)).map(item => {
    const supported = validQuote(item.responseQuote) && normalized(item.responseQuote) !== normalized(item.customerQuote);
    return { ...item, responseQuote: supported ? item.responseQuote : '', score: supported ? item.score : null,
      outcome: supported && validQuote(item.resolutionQuote) ? item.outcome : 'unclear', resolutionQuote: supported && validQuote(item.resolutionQuote) ? item.resolutionQuote : '', startSeconds: locate(item.customerQuote),
      responseStartSeconds: supported ? locate(item.responseQuote) : null };
  });
  const coachingPlan = z.array(z.object({
    criterion: z.string().min(1).max(200), quote: z.string().min(8).max(600),
    issue: z.string().min(1).max(1500), betterApproach: z.string().min(1).max(1500),
    practicePrompt: z.string().min(1).max(1500), successCheck: z.string().min(1).max(1500),
  })).max(5).parse(value.coachingPlan || []).filter(item => validQuote(item.quote))
    .map(item => ({ ...item, startSeconds: locate(item.quote) }));
  if (requireCoaching) {
    // A successful JSON response is not necessarily a complete coaching assessment.
    for (const category of SALES_RUBRIC) for (const name of category.criteria) {
      if (value.criteria.filter(item => item.category === category.id && item.name === name).length !== 1) {
        throw new Error('Coaching assessment omitted or duplicated rubric criteria.');
      }
    }
    if (!Array.isArray(value.objectionReview) || !Array.isArray(value.coachingPlan)) throw new Error('Coaching assessment is incomplete.');
    if (parsed.objections.length && !objectionReview.length) throw new Error('Coaching assessment omitted objection responses.');
    parsed.criteria = parsed.criteria.map(item => item.name === 'Objection Management'
      ? { ...item, score: mean(objectionReview.map(objection => objection.score)),
          rationale: objectionReview.length ? 'Based on the verified objection-response exchanges in Objection review.' : 'No observable objection-response exchange.',
          quote: objectionReview.find(objection => objection.score !== null)?.responseQuote || '',
          startSeconds: objectionReview.find(objection => objection.score !== null)?.responseStartSeconds ?? null }
      : item);
  }
  const general = scoreAnalysis(parsed.criteria);
  if (!script) return { ...parsed, ...general, rubricVersion: 2 };
  const review = z.object({ steps: z.array(z.object({
    name: z.string().trim().min(1).max(200), scriptQuote: z.string().trim().min(8).max(1500),
    status: z.enum(['followed','partial','deviation','missed','not_observable']), score: z.number().min(0).max(100).nullable(),
    rationale: z.string().trim().min(1).max(1500), quote: z.string().max(600), suggestion: z.string().max(1500),
  })).min(1).max(80) }).parse(value.scriptReview);
  const reference = normalized(script.body + ' ' + (script.scoring_guidance || ''));
  const seen = new Set();
  const steps = review.steps.filter(step => {
    const key = normalized(step.scriptQuote);
    if (!reference.includes(key) || seen.has(key)) return false;
    seen.add(key); return true;
  }).map(step => {
    if (step.status === 'not_observable' || step.score === null || !validQuote(step.quote)) return { ...step, status: 'not_observable', score: null, quote: '', startSeconds: null, rationale: 'Insufficient meeting evidence to assess this script requirement.', suggestion: '' };
    return { ...step, startSeconds: locate(step.quote) };
  });
  if (!steps.length) throw new Error('Analysis did not include verifiable script evidence.');
  if (requireCoaching && (parsed.growthAreas.length || steps.some(step => ['missed', 'partial', 'deviation'].includes(step.status)) || parsed.criteria.some(item => item.score !== null && item.score < 75)) && !coachingPlan.length) {
    throw new Error('Coaching assessment omitted actionable practice for observed weaknesses.');
  }
  const adherenceScore = mean(steps.map(step => step.score));
  const categories = general.categories.map(category => category.id === 'process' ? { ...category, score: adherenceScore } : category);
  const scored = categories.filter(category => category.score !== null);
  const weight = scored.reduce((sum, category) => sum + category.weight, 0);
  return { ...parsed, categories, overallScore: adherenceScore !== null && weight ? Math.round(scored.reduce((sum, category) => sum + category.score * category.weight, 0) / weight) : null,
    scoredWeight: weight, rubricVersion: requireCoaching ? SALES_ANALYSIS_VERSION : 3, objectionReview, coachingPlan,
    coverage: { evaluatedSkills: parsed.criteria.filter(item => item.category === 'skills' && item.score !== null).length, totalSkills: SALES_RUBRIC.find(category => category.id === 'skills').criteria.length }, generalScore: general.overallScore,
    scriptReview: { steps, adherenceScore, evaluatedSteps: steps.filter(step => step.score !== null).length, totalSteps: steps.length },
    script: { id: script.id, version: script.version, title: script.title, body: script.body, meetingType: script.meeting_type, scoringGuidance: script.scoring_guidance } };

}
export function mean(values) {
  const finite = values.filter(value => typeof value === 'number' && Number.isFinite(value));
  return finite.length ? Math.round(finite.reduce((sum, value) => sum + value, 0) / finite.length) : null;
}
export function scoreAnalysis(criteria) {
  const categories = SALES_RUBRIC.map(category => ({ ...category, score: mean(criteria.filter(item => item.category === category.id).map(item => item.score)) }));
  const scored = categories.filter(category => category.score !== null);
  const weight = scored.reduce((sum, category) => sum + category.weight, 0);
  return { categories, overallScore: weight ? Math.round(scored.reduce((sum, category) => sum + category.score * category.weight, 0) / weight) : null, scoredWeight: weight };
}

export function aggregateSales(records) {
  const groups = new Map();
  const teams = new Map();
  const daily = new Map();
  const objections = new Map();
  for (const record of records) {
    const id = String(record.rep_id);
    if (!groups.has(id)) groups.set(id, { id, name: record.rep_name, recordings: 0, wins: 0, durationSeconds: 0, scores: [], teams: new Set() });
    const rep = groups.get(id);
    rep.recordings++;
    rep.wins += record.outcome === 'won' ? 1 : 0;
    rep.durationSeconds += Number(record.duration_seconds || 0);
    rep.scores.push(record.analysis?.overallScore);
    if (record.team) rep.teams.add(record.team);
    const teamName = record.team || 'Unassigned';
    if (!teams.has(teamName)) teams.set(teamName, []);
    teams.get(teamName).push(record);
    const day = new Date(record.recorded_at).toISOString().slice(0, 10);
    if (!daily.has(day)) daily.set(day, { day, count: 0, scores: [] });
    daily.get(day).count++;
    daily.get(day).scores.push(record.analysis?.overallScore);
    for (const item of record.analysis?.objections || []) objections.set(item.text, (objections.get(item.text) || 0) + 1);
  }
  const leaderboard = [...groups.values()].map(({ scores, teams, ...rep }) => ({ ...rep, score: mean(scores), scoredRecordings: scores.filter(value => typeof value === 'number').length, teams: [...teams] }));
  return { count: records.length, analyzed: records.filter(record => record.analysis).length, averageScore: mean(records.map(record => record.analysis?.overallScore)), wins: records.filter(record => record.outcome === 'won').length, durationSeconds: records.reduce((sum, record) => sum + Number(record.duration_seconds || 0), 0), leaderboard,
    teams: [...teams].map(([name, items]) => ({ name, recordings: items.length, scoredRecordings: items.filter(item => typeof item.analysis?.overallScore === 'number').length, score: mean(items.map(item => item.analysis?.overallScore)), categories: SALES_RUBRIC.map(category => ({ id: category.id, score: mean(items.map(item => item.analysis?.categories?.find(value => value.id === category.id)?.score)) })) })),
    daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)).map(({ scores, ...day }) => ({ ...day, score: mean(scores) })),
    categories: SALES_RUBRIC.map(category => ({ ...category, score: mean(records.map(record => record.analysis?.categories?.find(item => item.id === category.id)?.score)) })),
    objections: [...objections].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count).slice(0, 10),
  };
}
