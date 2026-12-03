const form = document.querySelector<HTMLFormElement>('#pair')!
const note = document.querySelector<HTMLElement>('#notice')!
const fragment = new URLSearchParams(location.hash.slice(1)).get('invite')
if (fragment !== null) {
  ;(form.elements.namedItem('invite') as HTMLInputElement).value = fragment
  history.replaceState(null,'',location.pathname+location.search)
}
form.addEventListener('submit', async event => {
  event.preventDefault()
  const fields = new FormData(form)
  const button = form.querySelector('button')!
  button.disabled = true
  note.textContent = ''
  try {
    const reply = await fetch('./pair',{method:'POST',headers:{'Content-Type':'application/json','X-DSH-Gateway-Origin':location.origin},
      body:JSON.stringify({invitation:String(fields.get('invite') ?? '').trim(),name:fields.get('name')})})
    if (!reply.ok) {
      const {error} = await reply.json()
      note.textContent = error === 'invalid-invitation' ? '配对码无效、已过期或已使用。'
        : error === 'address-not-allowed' ? '此主机不在允许列表。' : '配对失败，请重试。'
      return
    }
    location.replace('/')
  } catch { note.textContent = '连接失败，请重试。' }
  finally { button.disabled = false }
})
