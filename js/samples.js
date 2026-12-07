/* Ukázkové siluety (vlastní jednoduché kresby). */
const SAMPLES = {
  bird: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 400 300">
  <rect width="400" height="300" fill="#fff"/>
  <g fill="#000">
    <ellipse cx="185" cy="160" rx="105" ry="68" transform="rotate(-14 185 160)"/>
    <circle cx="282" cy="98" r="46"/>
    <polygon points="318,84 372,102 318,116"/>
    <polygon points="104,162 18,214 34,240 128,196"/>
    <rect x="168" y="212" width="9" height="52"/>
    <rect x="206" y="206" width="9" height="58"/>
    <rect x="130" y="262" width="150" height="9" rx="4"/>
  </g>
  <circle cx="296" cy="90" r="8" fill="#fff"/>
</svg>`,
  gull: `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 400 300">
  <rect width="400" height="300" fill="#fff"/>
  <path fill="#000" d="M200 150 C 175 118, 125 78, 18 64 C 88 96, 138 128, 158 168
    C 150 178, 128 194, 104 220 C 136 210, 162 198, 184 184 L 200 196 L 216 184
    C 238 198, 264 210, 296 220 C 272 194, 250 178, 242 168 C 262 128, 312 96, 382 64
    C 275 78, 225 118, 200 150 Z"/>
  <ellipse fill="#000" cx="200" cy="150" rx="26" ry="44"/>
  <circle fill="#000" cx="200" cy="104" r="20"/>
  <polygon fill="#000" points="194,86 200,66 206,86"/>
</svg>`,
};
