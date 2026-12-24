// Minimal OpenAI Chat Completions helper with strict JSON-schema output.
// Secrets: OPENAI_API_KEY (required), OPENAI_MODEL (optional, must support vision).

export async function chatJSON<T>(opts: {
  name: string
  schema: Record<string, unknown>
  messages: unknown[]
  maxTokens?: number
  model?: string        // overrides OPENAI_MODEL for this call
  temperature?: number
}): Promise<T> {
  const apiKey = Deno.env.get('OPENAI_API_KEY')
  if (!apiKey) throw new Error('OPENAI_API_KEY secret is not set on the Supabase project.')
  const model = opts.model || Deno.env.get('OPENAI_MODEL') || 'gpt-4o-mini'

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: opts.messages,
      ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
      ...(opts.temperature != null ? { temperature: opts.temperature } : {}),
      response_format: {
        type: 'json_schema',
        json_schema: { name: opts.name, strict: true, schema: opts.schema },
      },
    }),
  })

  if (!res.ok) {
    const text = await res.text()
    let msg = text
    try { msg = JSON.parse(text).error?.message ?? text } catch { /* keep raw */ }
    throw new Error(`OpenAI error (${res.status}): ${msg}`)
  }

  const data = await res.json()
  const choice = data.choices?.[0]
  if (choice?.message?.refusal) throw new Error(choice.message.refusal)
  const content = choice?.message?.content
  if (!content) throw new Error('OpenAI returned an empty response.')
  return JSON.parse(content) as T
}
