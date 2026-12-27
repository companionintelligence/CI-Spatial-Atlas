import { loadLandmarks, type LandmarkPair } from './landmarks.js'
import { LandmarkView } from './LandmarkView.js'
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import {
  answerQuestion,
  compareVisits,
  describeChange,
  loadReplayFile,
  sampleReplay,
  type RoomReplay
} from './shared.js'
import { memoryMode, receiveMemory } from './receive.js'
import { Plan, type MapProps, type Mode } from './Plan.js'
import './review.css'

type Options = {
  Guide?: ComponentType<{ speaking: boolean }>
  Globe?: ComponentType<MapProps>
  Spatial?: ComponentType<MapProps>
  standalone?: boolean
  kitchen?: RoomReplay
  narration?: (pair: RoomReplay) => string | undefined
}
type Speech = 'silent' | 'talking' | 'unavailable'
const visits = ['earlier', 'later'] as const
const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
const statuses = { 'earlier-only': 'Earlier only', 'later-only': 'Later only', stable: 'Within 15 cm', moved: 'Moved' }

function download(pair: RoomReplay) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(pair, null, 2)], { type: 'application/json' }))
  a.download = 'visits.room.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

function Inspection({ pair, Guide, Globe, Spatial, narration }: { pair: RoomReplay } & Options) {
  const changes = useMemo(() => compareVisits(pair), [pair])
  const [mode, setMode] = useState<Mode>('both')
  const [focus, setFocus] = useState(changes[0].thingId)
  const item = changes.find((c) => c.thingId === focus)!
  const [world, setWorld] = useState(false)
  const [orbit, setOrbit] = useState(false)
  const [playing, play] = useState(false)
  const [speech, setSpeech] = useState<Speech>('silent')
  const utterance = useRef<SpeechSynthesisUtterance | null>(null)
  const [query, type] = useState('')
  const [response, say] = useState(() => answerQuestion(pair, 'What moved?'))
  const [asked, askedQuestion] = useState('')
  const clip = useRef<HTMLAudioElement | null>(null)
  function stop() {
    if (clip.current) {
      clip.current.pause()
      clip.current = null
    }
    if (utterance.current) {
      utterance.current = null
      window.speechSynthesis.cancel()
    }
  }
  useEffect(() => stop, [])
  useEffect(() => {
    if (!playing) return
    const id = setTimeout(() => {
      if (mode === 'earlier') setMode('later')
      else {
        setMode('both')
        play(false)
      }
    }, 2000)
    return () => clearTimeout(id)
  }, [mode, playing])
  function read() {
    if (utterance.current || clip.current) {
      stop()
      setSpeech('silent')
      return
    }
    // Prerecorded speech is only ever used for the exact, unmodified demo pair.
    const source = response === answerQuestion(pair, 'What moved?') ? narration?.(pair) : undefined
    if (source) {
      const audio = new Audio(source)
      clip.current = audio
      setSpeech('talking')
      audio.onended = () => {
        if (clip.current === audio) {
          clip.current = null
          setSpeech('silent')
        }
      }
      void audio.play().catch(() => {
        if (clip.current === audio) {
          clip.current = null
          setSpeech('unavailable')
        }
      })
      return
    }
    const synth = window.speechSynthesis
    const local = synth?.getVoices().find((v) => v.localService && /^en\b/i.test(v.lang))
    if (!local) {
      setSpeech('unavailable')
      return
    }
    const u = new SpeechSynthesisUtterance(response)
    u.voice = local
    u.lang = local.lang
    utterance.current = u
    u.onend = () => {
      if (utterance.current === u) {
        utterance.current = null
        setSpeech('silent')
      }
    }
    u.onerror = () => {
      if (utterance.current === u) {
        utterance.current = null
        setSpeech('unavailable')
      }
    }
    setSpeech('talking')
    synth.speak(u)
  }
  function answer(text: string, q = '') {
    stop()
    setSpeech('silent')
    say(text)
    askedQuestion(q)
  }
  function select(id: string) {
    const next = changes.find((c) => c.thingId === id)
    if (!next) return
    setFocus(id)
    answer(describeChange(pair, next))
    if (mode !== 'both' && !next[mode]) {
      play(false)
      setMode('both')
    }
  }
  function ask(question: string) {
    if (!question.trim()) return
    const reply = answerQuestion(pair, question, focus)
    const cited = changes.filter((c) => reply.startsWith(describeChange(pair, c)))
    if (cited.length === 1) {
      setFocus(cited[0].thingId)
      setMode('both')
      play(false)
    }
    answer(reply, question.trim())
    type('')
  }
  const mapProps = { mode, replay: pair, changes, thingId: focus, select }
  const located = pair.earlier.origin && pair.later.origin
  return (
    <>
      <div className="rr-title">
        <div>
          <small>
            {pair.earlier.simulated ? 'Simulation' : 'Imported comparison'} ·{' '}
            {located ? 'Located' : 'Local coordinates'}
          </small>
          <h1>{pair.later.room}</h1>
        </div>
        {!memoryMode() && <button onClick={() => download(pair)}>Save .room.json</button>}
      </div>
      <div className="rr-columns">
        <section aria-label="Visit explorer" className="rr-card rr-explorer">
          <div className="rr-timeline" role="group" aria-label="Visit">
            {visits.map((id, i) => (
              <button
                key={id}
                aria-pressed={mode === id}
                onClick={() => {
                  play(false)
                  setMode(id)
                }}
              >
                <small>{i ? 'Later' : 'Earlier'} · UTC</small>
                {stamp(pair[id].capturedAt)}
              </button>
            ))}
            <button
              aria-pressed={mode === 'both'}
              onClick={() => {
                play(false)
                setMode('both')
              }}
            >
              Compare
            </button>
          </div>
          <div className="rr-line">
            <div className="rr-legend">
              <span>Earlier</span>
              <span>Later</span>
              <span>Stable</span>
            </div>
            <button
              onClick={() => {
                setMode(playing ? 'both' : 'earlier')
                play(!playing)
              }}
            >
              {playing ? '■ Stop' : '▶ Play visits'}
            </button>
          </div>
          {Spatial && <div className="rr-actions" role="group" aria-label="Room view">
            <button aria-pressed={!world && !orbit} onClick={()=>{setWorld(false);setOrbit(false)}}>Floor plan</button>
            <button aria-pressed={!world && orbit} onClick={()=>{setWorld(false);setOrbit(true)}}>3D view</button>
            {located&&<button aria-pressed={world} onClick={()=>setWorld(true)}>Earth</button>}
          </div>}
          {world && Globe ? <Globe {...mapProps} /> : Spatial && orbit ? <Spatial {...mapProps}/> : <Plan {...mapProps} />}
          <div className="rr-line">
            <strong>
              {changes.indexOf(item) + 1} · {item.label}
            </strong>
            <span>{item.status === 'moved' ? item.distanceM!.toFixed(2) + ' m apart' : statuses[item.status]}</span>
          </div>
          <div className="rr-coords">
            {visits.map((v) => (
              <div key={v}>
                <small>{v} · x, y, z (m)</small>
                {item[v]?.position.map((n) => n.toFixed(2)).join('  ·  ') ?? 'No observation'}
              </div>
            ))}
          </div>
          <details>
            <summary>Inspect scan evidence</summary>
            <p>
              Leader lines separate overlapping labels. Positions are measured{' '}
              {located ? 'east, up and south' : 'in the shared local frame, with Y up'}. The line joins observations.
              The path and time in between are unknown. The view shows markers, without inferred walls.
            </p>
            <p>Thing ID · {item.thingId}</p>
            {visits.map((v) => (
              <p key={v}>
                {v} · {pair[v].scanId} ·{' '}
                {item[v] ? item[v]!.label + ' · ' + item[v]!.observationId : 'no linked sighting'}
                <br />
                Revision · {pair[v].revision}
              </p>
            ))}
            <p>Frame · {pair.earlier.frame}</p>
          </details>
          {Globe &&
            (located ? (
              <div className="rr-line">
                <span>
                  Local globe · origin accuracy{' '}
                  {visits
                    .map((v) => (pair[v].origin!.accuracyM == null ? 'unknown' : pair[v].origin!.accuracyM + ' m'))
                    .join(' / ')}
                </span>
                <button onClick={() => {setWorld(!world);setOrbit(false)}}>{world ? 'Room plan' : 'Explore on Earth'}</button>
              </div>
            ) : (
              <p>No verified origin for both visits. Explore the room locally.</p>
            ))}
        </section>
        <aside>
          <section aria-label="Visit guide" className="rr-card rr-guide">
            <div className="rr-dialog">
              {Guide && <Guide speaking={speech === 'talking'} />}
              <div>
                <small>{Guide ? 'Rose' : 'Atlas'} · Local guide</small>
                {asked && <p className="rr-query">{asked}</p>}
                <p role="status">{response}</p>
                <div className="rr-actions">
                  {changes.map((c, i) =>
                    response.includes(describeChange(pair, c)) ? (
                      <button
                        key={c.thingId}
                        onClick={() => {
                          select(c.thingId)
                          setMode('both')
                          play(false)
                          document.querySelector<HTMLDetailsElement>('.rr-explorer details')?.setAttribute('open', '')
                          document.querySelector('.rr-explorer details')?.scrollIntoView({ block: 'nearest' })
                        }}
                      >
                        Evidence {i + 1}
                      </button>
                    ) : null
                  )}
                </div>
                <button onClick={read}>{speech === 'talking' ? 'Stop reading' : 'Read aloud'}</button>
                {speech === 'unavailable' && (
                  <p role="alert">No local English voice is available. The answer stays here as text.</p>
                )}
              </div>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                ask(query)
              }}
            >
              <input
                aria-label="Ask about the visits"
                maxLength={300}
                placeholder="Where was the chair?"
                value={query}
                onChange={(e) => type(e.target.value)}
              />
              <button type="submit" disabled={!query.trim()}>
                Ask
              </button>
            </form>
            <div className="rr-actions">
              {['What moved?', 'What was missing?', 'What was new?'].map((q) => (
                <button key={q} onClick={() => ask(q)}>
                  {q}
                </button>
              ))}
            </div>
          </section>
          <section className="rr-card">
            <h2>Observations</h2>
            <p>
              {mode === 'both' ? 'Matching IDs' : mode === 'earlier' ? 'Earlier sightings' : 'Later sightings'} · 15 cm
              movement threshold
            </p>
            <div className="rr-items">
              {changes.map((c, i) =>
                mode !== 'both' && !c[mode] ? null : (
                  <button key={c.thingId} aria-pressed={c.thingId === focus} onClick={() => select(c.thingId)}>
                    <b>{i + 1}</b>
                    <strong>{c.label}</strong>
                    <span>{c.status === 'moved' ? c.distanceM!.toFixed(2) + ' m' : statuses[c.status]}</span>
                  </button>
                )
              )}
            </div>
          </section>
        </aside>
      </div>
    </>
  )
}

export function Review(options: Options) {
  const linked = memoryMode()
  const [landmarks, setLandmarks] = useState<LandmarkPair | null>(null)
  const [pair, setPair] = useState<RoomReplay | null>(() =>
    linked ? null : (options.standalone && options.kitchen) || sampleReplay()
  )
  const disconnect = useRef<null | (() => void)>(null)
  const [error, setError] = useState('')
  const ticket = useRef(0)
  const input = useRef<HTMLInputElement>(null)
  function clear() {
    disconnect.current?.()
    disconnect.current = null
    ticket.current++
    setLandmarks(null)
    setPair(null)
    setError('')
  }
  async function open(file: File) {
    clear()
    const current = ticket.current
    try {
      if (/\.landmarks\.json$/i.test(file.name)) {
        const points = await loadLandmarks(file)
        if (current === ticket.current) setLandmarks(points)
        return
      }
      const result = await loadReplayFile(file)
      if (current === ticket.current) setPair(result)
    } catch (e) {
      if (current === ticket.current) setError(e instanceof Error ? e.message : 'Cannot read these visits.')
    }
  }
  useEffect(() => {
    let disposed = false
    // Defer the single transferable port until after StrictMode's mount probe.
    queueMicrotask(() => {
      if (disposed || !linked) return
      disconnect.current = receiveMemory(setPair, (message) => {
        clear()
        setError(message)
      })
    })
    window.addEventListener('pagehide', clear)
    return () => {
      disposed = true
      disconnect.current?.()
      window.removeEventListener('pagehide', clear)
    }
  }, [linked])
  return (
    <main className="rr-view">
      <div className="rr-wrap">
        <header>
          <div className="rr-brand">
            <i aria-hidden="true" /> {options.Guide ? 'Companion Avatar' : 'Companion Atlas'} <span>/ Room replay</span>
          </div>
          <nav aria-label="Comparison">
            {!options.standalone && <a href={location.pathname}>Exit</a>}
            {!linked && !options.standalone && window.top === window && (
              <button onClick={() => {
                clear()
                history.replaceState(null, '', location.pathname + '#spatial-file')
                location.reload()
              }}>Open reviewed visits file</button>
            )}
            {!linked && options.kitchen && (
              <button
                onClick={() => {
                  clear()
                  setPair(options.kitchen!)
                }}
              >
                Kitchen
              </button>
            )}
            {!linked && (
              <button
                onClick={() => {
                  clear()
                  setPair(sampleReplay())
                }}
              >
                {options.kitchen ? 'Studio' : 'Sample'}
              </button>
            )}
            <button
              onClick={() => {
                clear()
                if (linked) setError('The private comparison ended.')
              }}
            >
              Clear
            </button>
            {!linked && (
              <input
                hidden
                type="file"
                ref={input}
                accept=".json,application/json"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (f) void open(f)
                }}
              />
            )}
            {!linked && (
              <button className="rr-open" onClick={() => input.current?.click()}>
                Open file
              </button>
            )}
          </nav>
        </header>
        {error && <p role="alert">{error}</p>}
        {landmarks ? (
          <LandmarkView key={ticket.current} pair={landmarks} />
        ) : pair ? (
          <Inspection key={ticket.current} {...options} pair={pair} />
        ) : (
          <h1>{linked ? (error ? 'Connection closed' : 'Waiting for Memory…') : 'Open a room comparison'}</h1>
        )}
        {linked ? (
          <footer>Private view · Keep the comparison open in Memory. Access is checked periodically.</footer>
        ) : (
          <footer>
            Open a .landmarks.json file for reviewed points or a .room.json export from Memory → Things → Room visits. This view keeps the comparison in this tab.
            Saved copies include positions and stay on your device until you delete them.
          </footer>
        )}
      </div>
    </main>
  )
}
