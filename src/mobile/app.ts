const form = document.querySelector<HTMLFormElement>('#pair')!
const fragment = new URLSearchParams(location.hash.slice(1)).get('invite')
if (fragment !== null) {
  ;(form.elements.namedItem('invite') as HTMLInputElement).value = fragment
  history.replaceState(null,'',location.pathname+location.search)
}
