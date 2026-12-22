function onSaved() {}
function bind(button: { addEventListener: (name: string, callback: () => void) => void }) {
  button.addEventListener("click", onSaved);
}
