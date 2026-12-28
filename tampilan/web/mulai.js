// Starts the toolkit's own host (js/host.js, unchanged) with tampilan.wasm.

// host.js always asks for `surface.wasm`.
const realFetch = window.fetch.bind(window)
window.fetch = (path, options) => realFetch(path === 'surface.wasm' ? 'tampilan.wasm' : path, options)

// host.js drops every key pressed with Ctrl, and Delete. The toolbar buttons exist as invisible HTML
// buttons, so press those. A switched-off button has no HTML button, and then nothing happens.
const press = name => document.querySelector(`#surface button[aria-label="${name}"]`)?.click()
window.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || e.altKey) return
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && e.key.toLowerCase() === 'z') press(e.shiftKey ? 'Redo' : 'Undo')
  else if (!ctrl && e.key === 'Delete') press('Delete')
  else return
  e.preventDefault()
}, true)

await import('./js/host.js')
