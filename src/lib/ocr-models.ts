export const OCR_MODEL_OPTIONS = [
  { id: 'gemini-flash', name: 'Gemini 2.5 Flash', provider: 'Gemini' },
  { id: 'gemini-flash-lite', name: 'Gemini 2.5 Flash Lite', provider: 'Gemini' },
  { id: 'nemotron-nano', name: 'Nemotron Nano 12B v2 VL', provider: 'OpenRouter · Free' },
  { id: 'gemma-4', name: 'Gemma 4 31B', provider: 'OpenRouter · Free' },
  { id: 'gemini-flash-lite-openrouter', name: 'Gemini 2.5 Flash Lite', provider: 'OpenRouter' },
] as const

export type OcrModelId = (typeof OCR_MODEL_OPTIONS)[number]['id']

export const DEFAULT_OCR_MODEL_ORDER: OcrModelId[] = OCR_MODEL_OPTIONS.map((model) => model.id)

const OCR_MODEL_IDS = new Set<string>(DEFAULT_OCR_MODEL_ORDER)

export function normalizeOcrModelOrder(value: unknown): OcrModelId[] {
  const requested = Array.isArray(value) ? value : []
  const included = new Set<OcrModelId>()
  const order: OcrModelId[] = []

  for (const item of requested) {
    if (typeof item !== 'string' || !OCR_MODEL_IDS.has(item)) continue
    const modelId = item as OcrModelId
    if (included.has(modelId)) continue
    included.add(modelId)
    order.push(modelId)
  }

  return [...order, ...DEFAULT_OCR_MODEL_ORDER.filter((modelId) => !included.has(modelId))]
}
