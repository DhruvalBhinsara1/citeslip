export async function onRequestGet({ env }) {
  return new Response(
    JSON.stringify({
      status: 'ok',
      mode: 'browser-indexeddb',
      groq_configured: Boolean(env.GROQ_API_KEY),
      voice_model_available: false,
    }),
    {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  )
}
