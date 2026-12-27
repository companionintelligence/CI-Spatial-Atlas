import { parseReplay, type RoomReplay } from './shared.js'

export const memoryMode = () => new URLSearchParams(location.search).get('memoryVisit') === '1'

// An admin-pinned Memory origin and a live opener are both required. Only a
// non-sensitive ready signal travels through window messaging. A transferred
// port belongs to this document, so navigating the popup cannot inherit it.
export function receiveMemory(show: (pair: RoomReplay) => void, clear: (message: string) => void): null | (() => void) {
  if (!memoryMode()) return null
  const config = (import.meta as unknown as { env?: Record<string, string> }).env
  const configured = config?.VITE_ROOM_MEMORY_ORIGIN
  const unavailable = 'The Memory connection is unavailable. Reopen this pair in Memory or use an exported file.'
  if (!configured || !window.opener || !window.isSecureContext || typeof MessageChannel === 'undefined') {
    clear(unavailable)
    return () => {}
  }
  let origin: string
  try {
    const url = new URL(configured)
    if (
      url.origin !== configured ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      )
    )
      throw new Error()
    origin = url.origin
  } catch {
    clear(unavailable)
    return () => {}
  }
  const { port1, port2 } = new MessageChannel()
  let deadline = Date.now() + 30000
  let active = true,
    received = false
  const close = () => {
    if (!active) return
    active = false
    port1.postMessage('close')
    port1.close()
    window.clearInterval(timer)
    window.removeEventListener('pagehide', expire)
    document.removeEventListener('visibilitychange', check)
  }
  const expire = () => {
    if (!active) return
    close()
    clear('The private comparison ended. Open it again from Memory.')
  }
  const check = () => {
    if (Date.now() >= deadline) expire()
  }
  const timer = window.setInterval(check, 1000)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('pagehide', expire)
  port1.onmessageerror = expire
  port1.onmessage = ({ data }) => {
    check()
    if (!active) return
    if (!received && data?.type === 'open') {
      try {
        const replay = parseReplay(data.pair)
        received = true
        show(replay)
      } catch {
        expire()
        return
      }
    } else if (!received || data !== 'renew') {
      expire()
      return
    }
    deadline = Date.now() + 45000
    port1.postMessage('accepted')
  }
  try {
    window.opener.postMessage('companion.room-ready/1', origin, [port2])
    window.opener = null
  } catch {
    expire()
  }
  return close
}
