export const STYLE = `
:root {
  color-scheme: light dark;
  --page: light-dark(#f3f7ec, #08211a);
  --card: light-dark(#fcfef8, #0e3026);
  --text: light-dark(#06231c, #e4f0d4);
  --soft: light-dark(#4b6358, #a9c9b4);
  --line: light-dark(#d2dfc6, #1f4a3c);
  --accent: light-dark(#0c6b49, #e4f0d4);
  --on-accent: light-dark(#ffffff, #07362b);
  --good: light-dark(#1d6b3a, #7fd69b);
  --bad: light-dark(#a8261b, #ff9c8f);
}
* { box-sizing: border-box; }
body {
  margin: 0 auto;
  max-width: 44rem;
  min-height: 100vh;
  padding: 0 1.25rem;
  display: flex;
  flex-direction: column;
  background: var(--page);
  color: var(--text);
  font: 1rem/1.55 system-ui, sans-serif;
}
main { flex: 1; padding: 1.5rem 0 3rem; }
header, header form, footer, .actions, .row { display: flex; gap: 1rem; }
header { align-items: center; justify-content: space-between; padding: 1rem 0; border-bottom: 1px solid var(--line); }
header form { align-items: center; min-width: 0; }
header span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--soft); }
footer { padding: 1rem 0; border-top: 1px solid var(--line); font-size: 0.9rem; }
h1 { font-size: 1.9rem; line-height: 1.2; letter-spacing: -0.02em; text-wrap: balance; overflow-wrap: anywhere; }
h2 { margin: 0; font-size: 1.2rem; }
a { color: var(--accent); }
footer a { color: var(--soft); }
.brand { display: flex; align-items: center; gap: 0.6rem; font-size: 1.2rem; font-weight: 700; text-decoration: none; color: var(--text); }
.brand img { border-radius: 50%; }
section { margin-top: 1.25rem; padding: 1.25rem; background: var(--card); border: 1px solid var(--line); border-radius: 0.75rem; }
section form { display: grid; gap: 1rem; }
label { display: grid; gap: 0.35rem; font-weight: 600; }
.row label { flex: 1; min-width: 0; }
input, select { width: 100%; min-height: 2.75rem; padding: 0.5rem 0.7rem; font: inherit; font-weight: 400; color: inherit; background: var(--page); border: 1px solid var(--soft); border-radius: 0.5rem; }
button, .button { display: inline-block; justify-self: start; min-height: 2.75rem; padding: 0.55rem 1.1rem; font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; color: var(--on-accent); background: var(--accent); border: 1px solid var(--accent); border-radius: 0.5rem; }
button.quiet, .button.quiet { flex-shrink: 0; color: var(--text); background: transparent; border-color: var(--soft); }
button:hover, .button:hover { filter: brightness(1.1); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.actions { flex-wrap: wrap; }
.feature { margin: 0.4rem 0 0; }
.status { color: var(--soft); overflow-wrap: anywhere; }
.status strong { color: var(--text); }
.hint { font-size: 0.9rem; font-weight: 400; color: var(--soft); }
.saved, .problem { margin: 0; font-weight: 600; }
.saved { color: var(--good); }
.problem { color: var(--bad); }
.servers { display: grid; gap: 0.6rem; padding: 0; list-style: none; }
.servers a { display: block; padding: 0.9rem 1.1rem; font-weight: 600; text-decoration: none; overflow-wrap: anywhere; color: var(--text); background: var(--card); border: 1px solid var(--line); border-radius: 0.6rem; }
.servers a:hover { border-color: var(--accent); }
summary { padding: 0.4rem 0; cursor: pointer; font-weight: 600; }
.channels { max-height: 18rem; overflow-y: auto; padding: 0.25rem 0.75rem; border: 1px solid var(--line); border-radius: 0.5rem; }
.check { display: flex; align-items: center; gap: 0.6rem; min-height: 2.5rem; font-weight: 400; overflow-wrap: anywhere; }
.check input { flex: none; width: 1.15rem; min-height: 1.15rem; accent-color: var(--accent); }
code { font-size: 0.92em; }
@media (max-width: 30rem) { .row { flex-direction: column; } }
`;
