// The private usage page: sign in, see what is used and left, sign out.
import { CHARS_PER_DAY } from './speak.js'
import { DAY, HOUR, readUsage, tokensPerDay } from './usage.js'

const COOKIE = 'citeslip_admin'
const SESSION_SECONDS = 7 * DAY
const GROQ_REQUESTS_PER_MINUTE = 10 // from Groq's limits page; not in its response headers
const SQUARES = 100

const bytes = (text) => new TextEncoder().encode(text)
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const num = (n) => Number(n).toLocaleString('en-IN')
const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`

function sameBytes(a, b) {
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

async function sameText(given, expected) {
  const [a, b] = await Promise.all([given, expected].map((t) => crypto.subtle.digest('SHA-256', bytes(t))))
  return sameBytes(new Uint8Array(a), new Uint8Array(b))
}

// Signed with the password, so changing the password signs every browser out.
async function sign(env, expires) {
  const key = await crypto.subtle.importKey('raw', bytes(env.ADMIN_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, bytes(`citeslip-admin:${env.ADMIN_USERNAME}:${expires}`))
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function signedIn(request, env, now) {
  const match = (request.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{1,12})\\.([0-9a-f]{64})(?:;|$)`))
  if (!match || Number(match[1]) * 1000 <= now) return false
  return sameBytes(bytes(match[2]), bytes(await sign(env, match[1])))
}

const cookie = (value, age) => `${COOKIE}=${value}; Path=/admin; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`

// The CiteSlip book mascot, from the same pixels as src/components/PixelMascot.jsx.
function mascot(mood, size) {
  const [I, S, D, P, G] = ['#7C2306', '#FE5E2A', '#E04714', '#FFFFFF', '#ECEAE4']
  const px = new Map()
  const put = (c, r, v) => px.set(`${c},${r}`, v)
  put(10, 0, I); put(11, 0, I); put(10, 1, P); put(11, 1, D)
  for (let r = 1; r <= 11; r++) {
    for (let c = 3; c <= 13; c++) {
      const edge = r === 1 || r === 11 || c === 3 || c === 13
      if ((r === 1 || r === 11) && (c === 3 || c === 13)) continue
      if (r === 1 && (c === 10 || c === 11)) continue
      if (edge) put(c, r, I)
      else if (c === 4) put(c, r, D)
      else if (r === 9) put(c, r, I)
      else if (r === 10) put(c, r, c % 2 ? P : G)
      else if (c === 5) put(c, r, r % 3 ? D : I)
      else put(c, r, r === 2 && c < 8 ? P : r === 8 ? D : S)
    }
  }
  const arms = mood === 'ok'
    ? [[1, 6, I], [2, 6, S], [1, 7, I], [2, 7, I], [14, 3, I], [15, 3, I], [14, 4, S], [15, 4, I], [14, 5, S], [15, 5, I], [14, 6, I], [15, 6, I]]
    : [[1, 6, I], [2, 6, S], [1, 7, I], [2, 7, I], [14, 6, S], [15, 6, I], [14, 7, I], [15, 7, I]]
  arms.forEach((a) => put(...a))
  for (const c of [5, 6, 10, 11]) { put(c, 12, I); put(c, 13, I) }
  const eyes = {
    ok: [[6, 6], [7, 5], [8, 6], [10, 6], [11, 5], [12, 6]],
    low: [[7, 4], [7, 5], [7, 6], [11, 4], [11, 5], [11, 6]],
    out: [[6, 6], [7, 6], [10, 6], [11, 6]],
    calm: [[7, 5], [7, 6], [11, 5], [11, 6]],
  }[mood]
  eyes.forEach(([c, r]) => put(c, r, I))
  return `<svg class="mascot" viewBox="0 0 16 14" width="${size}" height="${size * 0.875}" shape-rendering="crispEdges" aria-hidden="true">${[...px].map(([k, v]) => {
    const [x, y] = k.split(',')
    return `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${v}"/>`
  }).join('')}</svg>`
}

const STYLE = `
:root{color-scheme:light;--bg:#FFF9F5;--grid:#FBE9DF;--paper:#fff;--ink:#181210;--soft:#684E44;--line:#F0D5C8;--edge:#181210;--sun:#FE5E2A;--bar:#E04714;--empty:#FFE3D4;--ok:#0B7A43;--low:#8F5200;--out:#B3160A;--outbg:#FBE9E7}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0C0C0B;--grid:#171614;--paper:#141413;--ink:#F2F1EC;--soft:#A8A69E;--line:#2E2C28;--edge:#4A4640;--bar:#FE5E2A;--empty:#2A2622;--ok:#4ADE80;--low:#F5B54A;--out:#FF8A7C;--outbg:#311715}}
*{box-sizing:border-box;margin:0}
body{min-height:100vh;color:var(--ink);font:16px/1.5 "Instrument Sans",system-ui,sans-serif;background:var(--bg) linear-gradient(var(--grid) 1px,transparent 1px) 0 0/32px 32px;background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px);-webkit-font-smoothing:antialiased}
h1,h2{font-weight:600}a{color:inherit;text-underline-offset:3px}
button,input{font:inherit;color:inherit}button{cursor:pointer}
:focus-visible{outline:3px solid var(--sun);outline-offset:2px}
.mascot{display:block;flex:none}
.card{background:var(--paper);border:2px solid var(--edge);border-radius:18px}`

const LOGIN_STYLE = `
main{min-height:100vh;display:grid;place-content:center;padding:32px 20px;grid-template-columns:minmax(0,400px)}
.perch{margin:0 0 -5px 30px}
.card{padding:30px 28px 28px;box-shadow:0 5px 0 var(--edge)}
h1{font:400 40px/1.05 "Instrument Serif",Georgia,serif}.sub{color:var(--soft);margin:8px 0 24px}
label{display:block;font-weight:600;margin-bottom:6px}
.field{position:relative;margin-bottom:18px}
input{width:100%;height:50px;padding:0 14px;border:2px solid var(--edge);border-radius:11px;background:var(--bg);font-size:16px}
#password{padding-right:74px}
.show{position:absolute;right:7px;bottom:7px;height:36px;padding:0 11px;border:0;border-radius:8px;background:none;font-weight:600;font-size:14px;color:var(--soft)}.show:hover{color:var(--ink);background:var(--empty)}
.go{width:100%;height:52px;margin-top:6px;border:2px solid #181210;border-radius:26px;background:var(--sun);color:#181210;font-weight:700;box-shadow:0 3px 0 #181210;transition:transform .12s ease-out,box-shadow .12s ease-out}
.go:hover{background:#FF7344}.go:active{transform:translateY(3px);box-shadow:none}
.wrong{background:var(--outbg);color:var(--out);font-weight:600;border-radius:10px;padding:11px 14px;margin-bottom:18px}

.home{justify-self:center;margin-top:22px;padding:8px;font-weight:600}
@media (prefers-reduced-motion:reduce){.go{transition:none}}`

const USAGE_STYLE = `
main{max-width:980px;margin:auto;padding:28px 20px 56px}
header{display:flex;align-items:center;gap:14px;margin-bottom:26px}header h1{font-size:18px}header p{color:var(--soft);font-size:14px}header nav{display:flex;gap:10px;margin-left:auto}
.btn{display:flex;align-items:center;height:42px;padding:0 18px;border:2px solid var(--edge);border-radius:21px;background:var(--paper);font-weight:600;text-decoration:none;white-space:nowrap}.btn:hover{background:var(--empty)}
.hero{display:grid;grid-template-columns:1fr 1fr;gap:36px;align-items:center;padding:34px;box-shadow:0 5px 0 var(--edge)}
.left b{display:block;font:400 132px/.82 "Instrument Serif",Georgia,serif;letter-spacing:-.03em;margin-bottom:16px}
.left h2{font-size:24px;line-height:1.2}.left p{color:var(--soft);margin-top:10px;max-width:38ch}
.tone{font-weight:700}.tone.ok{color:var(--ok)}.tone.low{color:var(--low)}.tone.out{color:var(--out)}
.squares{display:grid;grid-template-columns:repeat(10,1fr);gap:5px;max-width:330px;margin-left:auto;width:100%}
.squares i{aspect-ratio:1;border-radius:3px;background:var(--empty)}.squares i.on{background:var(--sun)}
.key{display:flex;gap:18px;justify-content:flex-end;color:var(--soft);font-size:14px;margin-top:12px}.key span:before{content:"";display:inline-block;width:11px;height:11px;border-radius:2px;margin-right:7px;background:var(--empty)}.key .on:before{background:var(--sun)}
.facts{display:grid;grid-template-columns:repeat(4,1fr);margin:34px 0 38px}
.facts>div{padding:2px 24px}.facts>div+div{border-left:2px solid var(--line)}.facts>div:first-child{padding-left:0}
.facts dt{font-weight:600}.facts dd b{display:block;color:var(--ink);font-size:30px;font-weight:600;letter-spacing:-.02em;line-height:1.25;margin-top:4px}.facts dd{color:var(--soft);font-size:14px}
.meter{height:8px;border-radius:4px;background:var(--empty);overflow:hidden;margin:8px 0 7px}.meter i{display:block;height:100%;background:var(--bar)}
.charts{display:grid;grid-template-columns:1fr 1fr;gap:18px}.charts .card{border-width:1px;border-color:var(--line);padding:22px}
.charts h2{font-size:16px}.charts p{color:var(--soft);font-size:14px}
.plot{display:flex;align-items:flex-end;gap:2px;height:120px;margin-top:40px;border-bottom:1px solid var(--line)}
.col{flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center;position:relative;outline-offset:0}
.col i{width:min(22px,82%);background:var(--bar);border-radius:4px 4px 0 0}.col:hover i,.col:focus i{opacity:.7}
.col span{display:none;position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);background:var(--ink);color:var(--bg);font-size:13px;padding:4px 9px;border-radius:7px;white-space:nowrap;z-index:1}
.col:hover span,.col:focus span{display:block}.col.a span{left:0;transform:none}.col.z span{left:auto;right:0;transform:none}
.axis{display:flex;justify-content:space-between;color:var(--soft);font-size:13px;margin-top:6px}
details{margin-top:22px}summary{cursor:pointer;font-weight:600;width:max-content}.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;margin-top:10px;font-size:14px;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:8px;border-bottom:1px solid var(--line);white-space:nowrap}th:first-child,td:first-child{text-align:left;padding-left:0}
footer{color:var(--soft);font-size:14px;margin-top:30px;max-width:76ch}footer p+p{margin-top:8px}
@media (max-width:760px){.hero{grid-template-columns:1fr;gap:28px;padding:26px 22px}.left b{font-size:104px}.squares{margin:0;max-width:none;grid-template-columns:repeat(20,1fr);gap:4px}.key{justify-content:flex-start}.charts{grid-template-columns:1fr}.facts{grid-template-columns:1fr;gap:18px}.facts>div{padding:0}.facts>div+div{border-left:0;border-top:2px solid var(--line);padding-top:18px}}
@media (max-width:480px){header .mascot{display:none}header nav{gap:8px}.btn{padding:0 14px;font-size:15px}header h1{font-size:17px}}`

const SCRIPT = `
const show=document.querySelector('.show'),pass=document.getElementById('password');
show?.addEventListener('click',()=>{const hidden=pass.type==='password';pass.type=hidden?'text':'password';show.textContent=hidden?'Hide':'Show';show.setAttribute('aria-pressed',hidden);pass.focus()});
const live=document.getElementById('live');
const refresh=async()=>{if(document.hidden||live.querySelector('.col:hover')||live.contains(document.activeElement))return;try{const r=await fetch('/admin');if(!r.ok)return;const next=new DOMParser().parseFromString(await r.text(),'text/html').getElementById('live');if(!next){location.reload();return}const open=live.querySelector('details')?.open;live.replaceChildren(...next.childNodes);if(open)live.querySelector('details').open=true}catch{}};
if(live){setInterval(refresh,30000);document.addEventListener('visibilitychange',refresh)}`

function html(title, style, body, status = 200, headers = {}) {
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title><link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=Instrument+Serif&display=swap">
<style>${STYLE}${style}</style></head><body>${body}<script nonce="${nonce}">${SCRIPT}</script></body></html>`, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'same-origin',
      'Strict-Transport-Security': 'max-age=31536000',
      'Content-Security-Policy': `default-src 'none'; img-src 'self'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
      ...headers,
    },
  })
}

function loginPage({ error = '', username = '', status = 200, headers } = {}) {
  return html('Sign in to CiteSlip usage', LOGIN_STYLE, `<main><div class="perch">${mascot(error ? 'low' : 'calm', 76)}</div>
<form class="card" method="post" action="/admin/login">
<h1>CiteSlip usage</h1><p class="sub">Sign in to see what’s used and what’s left.</p>
${error ? `<p class="wrong" role="alert">${error}</p>` : ''}
<div class="field"><label for="username">Username</label><input id="username" name="username" value="${esc(username)}" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="100" required${username ? '' : ' autofocus'}></div>
<div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="500" required${username ? ' autofocus' : ''}><button class="show" type="button" aria-pressed="false" aria-label="Show password">Show</button></div>
<button class="go">Sign in</button></form><a class="home" href="/">Back to CiteSlip</a></main>`, status, headers)
}

const messagePage = (title, text, status) => html(title, LOGIN_STYLE, `<main><div class="perch">${mascot('out', 76)}</div><div class="card"><h1>${title}</h1><p class="sub" style="margin-bottom:0">${text}</p></div><a class="home" href="/">Back to CiteSlip</a></main>`, status)

const when = (s, opts) => new Date(s * 1000).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...opts })
const clock = (s) => when(s, { hour: 'numeric', minute: '2-digit' })
const dayName = (d) => new Date(d * DAY * 1000).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' })
const hourName = (h) => new Date(h * HOUR * 1000).toLocaleTimeString('en-IN', { timeZone: 'UTC', hour: 'numeric', hour12: true })
const wait = (s) => (s < 90 ? 'about a minute' : s < 5400 ? `about ${Math.round(s / 60)} minutes` : `about ${Math.round(s / 3600)} hours`)

function chart(title, note, items, from) {
  const busiest = items.reduce((a, b) => (b.value > a.value ? b : a))
  const top = Math.max(5, busiest.value) // so one or two questions don't look like a rush
  const cols = items.map((i, n) => {
    const side = n < items.length * 0.25 ? ' a' : n >= items.length * 0.75 ? ' z' : ''
    return `<div class="col${side}" tabindex="0" role="img" aria-label="${i.label}: ${plural(i.value, 'question')}"><i style="height:${i.value ? Math.max(3, (i.value / top) * 100).toFixed(1) : 0}%"></i><span>${i.label}: ${plural(i.value, 'question')}</span></div>`
  }).join('')
  return `<section class="card"><h2>${title}</h2><p>${note}${busiest.value > 1 ? `. Busiest: ${busiest.label}, ${num(busiest.value)}` : ''}</p><div class="plot">${cols}</div><div class="axis"><span>${from}</span><span>Now</span></div></section>`
}

export function usageMood(u) {
  if (!u.limits) return 'calm'
  const left = u.questionsLeft ?? u.requestsLeft
  return left <= 0 ? 'out' : left <= u.limits.requests_limit * 0.2 ? 'low' : 'ok'
}

export function renderUsage(u) {
  const mood = usageMood(u)
  const limit = u.limits?.requests_limit
  const left = u.limits ? Math.max(0, u.questionsLeft ?? u.requestsLeft) : null
  const byTokens = left !== null && left < u.requestsLeft
  const on = limit ? Math.min(SQUARES, left ? Math.max(1, Math.round((left / limit) * SQUARES)) : 0) : 0
  const perMinute = u.limits?.tokens_limit && u.perQuestion
    ? Math.min(GROQ_REQUESTS_PER_MINUTE, Math.floor(u.limits.tokens_limit / u.perQuestion)) : null
  const tokensShare = Math.min(100, (u.day.tokens / u.tokensPerDay) * 100)
  const line = {
    calm: 'Groq reports your limit with each answer, so it appears here after the next question.',
    ok: `<span class="tone ok">Plenty left.</span> Groq gives one back every ${u.refill ? Math.max(1, Math.round(u.refill / 60)) : ''} minutes or so, up to ${num(limit || 0)}.`,
    low: `<span class="tone low">Running low.</span> ${byTokens ? 'Long answers have used most of today’s tokens.' : `The next one comes back in ${wait(u.nextIn || 60)}.`}`,
    out: `<span class="tone out">Used up.</span> ${byTokens ? 'Today’s tokens are gone. They free up as the last 24 hours move on.' : `The next one comes back in ${wait(u.nextIn || 60)}.`} Until then, visitors see a message asking them to try again later.`,
  }[mood]
  const problems = u.day.refused + u.day.failed
  const answered = u.days.reduce((sum, d) => sum + d.questions, 0)

  return `<header>${mascot(mood, 46)}<div><h1>CiteSlip usage</h1><p>Updated ${clock(u.at)}</p></div><nav><a class="btn" href="/">Home</a><form method="post" action="/admin/logout"><button class="btn">Sign out</button></form></nav></header>
<section class="card hero"><div class="left">${left === null ? '<h2>Waiting for the first question</h2>' : `<b>${num(left)}</b><h2>${left === 1 ? 'question' : 'questions'} left of ${num(limit)}</h2>`}<p>${line}</p></div>
<div><div class="squares" role="img" aria-label="${left === null ? 'Not known yet' : `${num(left)} of ${num(limit)} questions left`}">${Array.from({ length: SQUARES }, (_, i) => `<i${i < on ? ' class="on"' : ''}></i>`).join('')}</div>
<div class="key"><span class="on">Left</span><span>Used</span></div></div></section>
<dl class="facts">
<div><dt>Tokens, last 24 hours</dt><dd><b>${num(u.tokensLeft)} left</b><div class="meter" role="meter" aria-label="Tokens used" aria-valuemin="0" aria-valuemax="${u.tokensPerDay}" aria-valuenow="${Math.min(u.day.tokens, u.tokensPerDay)}"><i style="width:${tokensShare.toFixed(1)}%"></i></div>${num(u.day.tokens)} used of ${num(u.tokensPerDay)}</dd></div>
<div><dt>Questions a minute</dt><dd><b>${perMinute === null ? 'Not known yet' : num(perMinute)}</b>${u.perQuestion ? `The most Groq allows, for all visitors together. Each uses about ${num(u.perQuestion)} tokens.` : 'The most Groq allows, for all visitors together.'}</dd></div>
<div><dt>Voice questions</dt><dd><b>${u.voice ? `${num(u.voice.left)} left` : 'None yet'}</b>${u.voice ? `Of ${num(u.voice.limit)} a day. ` : ''}The reading voice has used ${num(u.speechChars)} of ${num(CHARS_PER_DAY)} free letters today.</dd></div>
<div><dt>Problems, last 24 hours</dt><dd><b>${problems ? num(problems) : 'None'}</b>${problems ? `${num(u.day.refused)} turned away by Groq’s limit, ${plural(u.day.failed, 'other error')}.` : 'Every question to Groq got an answer.'}</dd></div>
</dl>
<div class="charts">
${chart('Last 24 hours', `${plural(u.day.questions, 'question')} answered`, u.hours.map((h) => ({ label: hourName(h.hour), value: h.questions })), hourName(u.hours[0].hour))}
${chart('Last 14 days', `${plural(answered, 'question')} answered`, u.days.map((d) => ({ label: dayName(d.day), value: d.questions })), dayName(u.days[0].day))}
</div>
<details><summary>See every day as a table</summary><div class="scroll"><table><tr><th>Day</th><th>Questions</th><th>Tokens counted</th><th>Tokens in</th><th>Tokens out</th><th>Turned away</th><th>Other errors</th></tr>
${[...u.days].reverse().map((d) => `<tr><td>${dayName(d.day)}</td>${[d.questions, d.tokens, d.tokensIn, d.tokensOut, d.refused, d.failed].map((n) => `<td>${num(n)}</td>`).join('')}</tr>`).join('')}</table></div></details>
<footer><p>${u.since ? `Counting since ${when(u.since, { day: 'numeric', month: 'short' })}. ` : ''}${u.limits ? `Model: ${esc(u.limits.model)}. ` : ''}Times are in Indian time. <a href="https://console.groq.com/settings/limits" target="_blank" rel="noopener noreferrer">See your limits on Groq</a></p>
<p>Only totals are stored: no questions, documents or visitors. Other apps on the same Groq account use up the same limit.</p></footer>`
}

const goHome = (setCookie) => new Response(null, { status: 303, headers: { Location: '/admin', 'Cache-Control': 'no-store', 'Set-Cookie': setCookie } })

export async function adminRoute(request, env, url, { limited, foreign }, now = Date.now()) {
  const path = url.pathname.replace(/\/$/, '')
  const post = request.method === 'POST'
  if (!env.ADMIN_PASSWORD || !env.ADMIN_USERNAME) {
    return messagePage('Switched off', 'This page has no password yet.', 503)
  }
  if (limited) {
    return post
      ? loginPage({ error: 'Too many tries. Wait a minute, then try again.', status: 429, headers: { 'Retry-After': '60' } })
      : messagePage('Slow down', 'Too many requests. Try again in a minute.', 429)
  }
  if (post && foreign) return messagePage('Not allowed', 'That request came from another site.', 403)

  if (post && path === '/admin/login') {
    let form
    try {
      if (Number(request.headers.get('Content-Length') || 0) > 4096) throw new Error('too large')
      form = new URLSearchParams((await request.text()).slice(0, 4096))
    } catch {
      return loginPage({ error: 'That didn’t work. Please try again.', status: 400 })
    }
    const username = (form.get('username') || '').trim()
    const [nameOk, passwordOk] = await Promise.all([
      sameText(username.toLowerCase(), env.ADMIN_USERNAME.toLowerCase()),
      sameText(form.get('password') || '', env.ADMIN_PASSWORD),
    ])
    if (!nameOk || !passwordOk) {
      return loginPage({ error: 'Wrong username or password.', username: username.slice(0, 100), status: 401 })
    }
    const expires = Math.floor(now / 1000) + SESSION_SECONDS
    return goHome(cookie(`${expires}.${await sign(env, expires)}`, SESSION_SECONDS))
  }
  if (post && path === '/admin/logout') return goHome(cookie('', 0))
  if (path !== '/admin' || (request.method !== 'GET' && request.method !== 'HEAD')) {
    return Response.redirect(new URL('/admin', url).href, 303)
  }

  if (!(await signedIn(request, env, now))) return loginPage()
  try {
    const usage = await readUsage(env.USAGE_DB, tokensPerDay(env), now)
    return html('CiteSlip usage', USAGE_STYLE, `<main id="live">${renderUsage(usage)}</main>`)
  } catch (error) {
    console.error('usage page failed', error)
    return messagePage('Numbers unavailable', 'The usage database could not be read. Check that it exists and its migration has run.', 500)
  }
}
