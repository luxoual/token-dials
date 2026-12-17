# Token Dials

An overlay panel for tweaking a site's design tokens while you look at the
site. It reads the CSS custom properties on the page you're on, groups color
primitives into ramps (`--color-blue-50` … `--color-blue-950`), and lets you
reshape a whole ramp with a few OKLCH dials (hue, chroma, lightness range,
chroma peak and falloff, hue shift), each with a one-line tooltip. You can also change one
color and watch the rest of the ramp follow. Every change shows up live on the
page through your semantic and component tokens. When it looks right, copy the
diff (for an agent, as CSS or as JSON) and have the source updated. It never
writes to your files. The whole thing is one dependency-free script,
`dist/token-dials.js`, which exposes `window.TokenDials = { open, close, toggle }`.

## How to use it

**1. Chrome extension (recommended, no project changes)**

```bash
npm install && npm run build      # also copies the bundle into extension/
```

Open `chrome://extensions`, turn on Developer mode, click **Load unpacked**
and pick the `extension/` folder. Then click the toolbar icon or press
**Alt+Shift+T** on any page. In the extension's Options you can turn on
"Always on for localhost", which preloads the panel on localhost and
127.0.0.1 so the in-page **Alt+T** works right away. For `file://` pages,
enable "Allow access to file URLs" on the extension card. After each rebuild,
hit the reload arrow on the card.

**2. Bookmarklet (fallback when Chrome isn't an option)**

```bash
npx serve dist -l 5599
```

```js
javascript:(()=>{if(window.TokenDials)return TokenDials.toggle();const s=document.createElement('script');s.src='http://localhost:5599/token-dials.js?'+Date.now();s.onload=()=>TokenDials.open();s.onerror=()=>alert('Token Dials: start `npx serve dist -l 5599` first');document.documentElement.appendChild(s)})()
```

Strict Content-Security-Policy pages block this; use the extension.

**Applying changes (optional skill)**

```bash
ln -s "$PWD/skill/token-dials" ~/.claude/skills/token-dials
```

The panel's **Copy for agent** output already works pasted into any agent.
The skill just makes it more careful: paste it and say "apply these token changes". The skill finds
each token's definition (CSS, Tailwind v4 `@theme`, SCSS, JS/TS objects or
tokens.json), keeps the file's color format (hex or oklch), changes only the
listed tokens and checks the result.

## Keys

| Key | Does |
| --- | --- |
| Alt+Shift+T | Open/close (extension) |
| Alt+T | Open/close (once loaded on the page) |
| ⌘Z / ⇧⌘Z (Ctrl+Z / Ctrl+Y) | Undo / redo. A whole slider drag is one step. |
| Hold `\` | Compare with the page's original colors |

The panel re-reads tokens by itself when the page's CSS changes (HMR, route
changes), keeping your edits. Header ⟲ resets everything (and is undoable).

## Limits

- Colors only for now.
- Tailwind v4 drops unused vars. Partial ramps on the 50–950 scale are filled
  in and exported whole; ramps the page never uses don't show up.
- `@theme inline` bakes values into utilities, so those won't update live.
- Vars defined inside other components' shadow roots aren't read.

## Development

```bash
npm run build    # bundle to dist/token-dials.js and copy to extension/
npm run watch    # rebuild on change (dist only; run build to refresh extension/)
npm test         # node --test test/
open demo/index.html   # test page using the portfolio token system
node scripts/make-icons.js   # regenerate extension icons (no deps)
```

## Architecture

| Path | What it does |
|---|---|
| `src/core/color.js` | Color math: OKLCH ⇄ sRGB, parsing, gamut mapping, contrast |
| `src/core/ramp.js` | Builds a ramp from dial settings; `fitRamp()` works the settings out from an existing ramp; `DIALS` |
| `src/scan/tokens.js` | Finds tokens in the page's stylesheets, sorts them into primitive, semantic and component, and groups ramps |
| `src/scan/live.js` | Applies and reverts overrides on `<html>`, saves them to localStorage, exports the diff (agent, CSS, JSON) |
| `src/ui/panel.js`, `styles.js` | The overlay, in a Shadow DOM so page CSS and panel CSS never mix |
| `src/index.js` | Entry point: `window.TokenDials` |
| `extension/` | Chrome MV3 extension that injects the bundle into the page (main world) on click |
| `skill/token-dials/` | Claude Code skill: set up the panel in a project and apply an export |
| `demo/index.html` | Test page |

See `SPEC.md` for the full design.
