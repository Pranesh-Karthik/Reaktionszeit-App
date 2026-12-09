import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import participantTools from 'participant-tools';
const { usernameKey, validAge, summarize } = participantTools;

const testLabels = {
  visual: 'Visuell',
  audio: 'Akustisch',
};

function formatMs(value) {
  return `${Math.round(value)} ms`;
}

export default function App() {
  const [participantName, setParticipantName] = useState('');
  const [participantAge, setParticipantAge] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [testType, setTestType] = useState('visual');
  const [responseKeyMode, setResponseKeyMode] = useState('space');
  const [customResponseKey, setCustomResponseKey] = useState(null);
  const responseKey = responseKeyMode === 'space'
    ? { code: 'Space', label: 'Leertaste' } : customResponseKey;
  const [phase, setPhase] = useState('idle');
  const [device, setDevice] = useState(null);
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [latestResult, setLatestResult] = useState(null);
  const [isAudioReady, setIsAudioReady] = useState(true);
  const timerRef = useRef(null);
  const phaseRef = useRef('idle');
  const stimulusAtRef = useRef(null);
  const audioContextRef = useRef(null);
  const pendingResultRef = useRef(null);
  const activeParticipantRef = useRef(null);
  const activeResponseKeyRef = useRef({ code: 'Space', label: 'Leertaste' });

  const transitionTo = useCallback((nextPhase) => {
    phaseRef.current = nextPhase;
    setPhase(nextPhase);
  }, []);

  const refreshRecords = useCallback(async () => {
    try {
      const result = await window.reactionApp.loadResults();
      setRecords(result.records || []);
    } catch (loadError) {
      setError(`Ergebnisse konnten nicht geladen werden: ${loadError.message}`);
    }
  }, []);

  useEffect(() => {
    window.reactionApp.getDeviceInfo()
      .then(setDevice)
      .catch((deviceError) => setError(`Geräteinformationen nicht verfügbar: ${deviceError.message}`));
    refreshRecords();
  }, [refreshRecords]);

  useEffect(() => () => {
    window.clearTimeout(timerRef.current);
    audioContextRef.current?.close().catch(() => {});
  }, []);

  const participants = useMemo(() => {
    const byName = new Map();
    for (const record of records) {
      const key = usernameKey(record.participantName);
      if (key) {
        const previous = byName.get(key);
        byName.set(key, {
          participantName: previous?.participantName || record.participantName,
          age: record.age ?? previous?.age ?? null,
        });
      }
    }
    return [...byName.values()].sort((a, b) => a.participantName.localeCompare(b.participantName));
  }, [records]);

  const selectedProfile = participants.find((person) => usernameKey(person.participantName) === selectedProfileId);
  const statistics = useMemo(() => Object.entries(testLabels).map(([key, label]) => {
    const sameType = records.filter((r) => r.testType === label);
    const name = usernameKey(selectedProfile?.participantName || participantName);
    return { key, label,
      own: summarize(sameType.filter((r) => usernameKey(r.participantName) === name)),
      others: summarize(sameType.filter((r) => usernameKey(r.participantName) !== name)),
    };
  }), [records, participantName, selectedProfile]);

  const startAudioSignal = useCallback(async () => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) throw new Error('Audioausgabe wird auf diesem Gerät nicht unterstützt.');

    const context = audioContextRef.current || new AudioContextClass();
    audioContextRef.current = context;
    await context.resume();

    const startAt = context.currentTime + 0.12;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(0.18, startAt + 0.01);
    gain.gain.setValueAtTime(0.18, startAt + 0.16);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.19);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + 0.2);

    // Map the scheduled Web Audio time to the app clock where the browser supports it.
    if (typeof context.getOutputTimestamp === 'function') {
      const outputClock = context.getOutputTimestamp();
      stimulusAtRef.current = Number.isFinite(outputClock.performanceTime) && outputClock.performanceTime > 0
        ? outputClock.performanceTime + ((startAt - outputClock.contextTime) * 1000)
        : performance.now() + 120;
    } else {
      stimulusAtRef.current = performance.now() + 120;
    }
    const waitUntilOutputMs = Math.max(0, stimulusAtRef.current - performance.now());
    timerRef.current = window.setTimeout(() => transitionTo('signal'), waitUntilOutputMs);
  }, [transitionTo]);

  const triggerSignal = useCallback(async () => {
    if (testType === 'audio') {
      try {
        await startAudioSignal();
        setIsAudioReady(true);
      } catch (signalError) {
        setIsAudioReady(false);
        setError(`Ton konnte nicht gestartet werden: ${signalError.message}`);
        transitionTo('idle');
      }
      return;
    }

    window.requestAnimationFrame(() => {
      stimulusAtRef.current = performance.now();
      transitionTo('signal');
    });
  }, [startAudioSignal, testType, transitionTo]);

  const startTest = async () => {
    if (!responseKey) {
      setError('Bitte zuerst eine eigene Reaktionstaste festlegen.');
      return;
    }
    const nameToSave = (selectedProfile?.participantName || participantName).trim();
    if (!nameToSave) {
      setError('Bitte zuerst einen Benutzernamen eingeben.');
      return;
    }
    if (!selectedProfile && participants.some((person) => usernameKey(person.participantName) === usernameKey(nameToSave))) {
      setError('Dieser Benutzername existiert bereits. Bitte einen anderen Namen wählen oder das gespeicherte Profil auswählen.');
      return;
    }
    const age = validAge(selectedProfile?.age ?? participantAge);
    if (age === null) {
      setError('Bitte ein ganzzahliges Alter zwischen 1 und 120 Jahren eingeben.');
      return;
    }
    activeParticipantRef.current = { participantName: nameToSave, age, isNewParticipant: !selectedProfile };
    activeResponseKeyRef.current = responseKey;
    setError('');
    setLatestResult(null);
    setIsAudioReady(true);
    stimulusAtRef.current = null;

    if (testType === 'audio') {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) {
        setIsAudioReady(false);
        setError('Audioausgabe wird auf diesem Gerät nicht unterstützt.');
        return;
      }
      try {
        audioContextRef.current = audioContextRef.current || new AudioContextClass();
        await audioContextRef.current.resume();
      } catch (audioError) {
        setIsAudioReady(false);
        setError(`Audioausgabe konnte nicht vorbereitet werden: ${audioError.message}`);
        return;
      }
    }

    transitionTo('waiting');

    // The delay is randomized to make the cue less predictable; the range is a prototype setting.
    const delay = 1500 + Math.random() * 2000;
    timerRef.current = window.setTimeout(triggerSignal, delay);
  };

  const saveResponse = useCallback(async () => {
    if (phaseRef.current !== 'signal' || stimulusAtRef.current === null) return;
    const reactionTimeMs = performance.now() - stimulusAtRef.current;
    transitionTo('saving');
    setError('');

    const result = {
      runId: crypto.randomUUID(),
      age: activeParticipantRef.current.age,
      isNewParticipant: activeParticipantRef.current.isNewParticipant,
      participantName: activeParticipantRef.current?.participantName || participantName.trim(),
      testType: testLabels[testType],
      reactionTimeMs,
      timestamp: new Date().toISOString(),
      device: device || {},
    };
    pendingResultRef.current = result;

    try {
      const saved = await window.reactionApp.saveResult(result);
      setLatestResult(saved.record);
      setRecords((previous) => [...previous, {
        runId: saved.record.runId,
        age: saved.record.age,
        participantName: saved.record.participantName,
        testType: saved.record.testType,
        reactionTimeMs: saved.record.reactionTimeMs,
        timestamp: saved.record.timestamp,
      }]);
      setParticipantAge(String(saved.record.age));
      setParticipantName(saved.record.participantName);
      setSelectedProfileId(usernameKey(saved.record.participantName));
      pendingResultRef.current = null;
      transitionTo('done');
    } catch (saveError) {
      setError(`Speichern fehlgeschlagen: ${saveError.message}. Schließe die Excel-Datei und versuche es erneut.`);
      transitionTo('save-error');
    }
  }, [device, participantName, testType, transitionTo]);

  const retrySave = async () => {
    if (!pendingResultRef.current) return;
    transitionTo('saving');
    setError('');
    try {
      const saved = await window.reactionApp.saveResult(pendingResultRef.current);
      setLatestResult(saved.record);
      setParticipantAge(String(saved.record.age));
      setParticipantName(saved.record.participantName);
      setSelectedProfileId(usernameKey(saved.record.participantName));
      await refreshRecords();
      pendingResultRef.current = null;
      transitionTo('done');
    } catch (saveError) {
      setError(`Speichern fehlgeschlagen: ${saveError.message}.`);
      transitionTo('save-error');
    }
  };

  const selectProfile = (event) => {
    const nextId = event.target.value;
    setSelectedProfileId(nextId);
    setError('');
    if (nextId === '') {
      setParticipantName('');
      setParticipantAge('');
      return;
    }
    const profile = participants.find((person) => usernameKey(person.participantName) === nextId);
    if (profile) {
      setParticipantName(profile.participantName);
      setParticipantAge(profile.age == null ? '' : String(profile.age));
    }
  };

  const repeatMeasurement = () => {
    const confirmed = window.confirm(
      'Der aktuelle Durchgang wurde nicht gespeichert und wird verworfen. Möchtest du den Test trotzdem erneut durchführen?',
    );
    if (!confirmed) return;
    pendingResultRef.current = null;
    stimulusAtRef.current = null;
    setLatestResult(null);
    setError('');
    transitionTo('idle');
  };

  const cancelTest = () => {
    window.clearTimeout(timerRef.current);
    stimulusAtRef.current = null;
    transitionTo('idle');
    setError('Durchgang abgebrochen.');
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (!['waiting', 'signal'].includes(phaseRef.current)) return;
      // Prevent a focused button from treating Space/Enter as a mouse response
      // when a different response key is selected.
      event.preventDefault();
      if (event.code !== activeResponseKeyRef.current.code || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (phaseRef.current === 'signal') {
        event.preventDefault();
        saveResponse();
      } else if (phaseRef.current === 'waiting') {
        event.preventDefault();
        window.clearTimeout(timerRef.current);
        stimulusAtRef.current = null;
        transitionTo('idle');
        setError('Zu früh gedrückt. Bitte starte den Durchgang erneut.');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveResponse, transitionTo]);

  const isActive = ['waiting', 'signal', 'saving'].includes(phase);
  const cueActive = phase === 'signal' && testType === 'visual';

  return (
    <main className={`app-shell ${cueActive ? 'cue-active' : ''}`}>
      <header className="topbar">
        <div className="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M3 17h6l4-10 6 18 4-10h6" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg></div>
        <div>
          <p className="eyebrow">REAKTIONSZEITMESSUNG</p>
          <h1>Reaktionslabor<span className="brand-period">.</span></h1>
        </div>
        <div className="local-badge"><span /> Lokale Speicherung</div>
      </header>

      <div className="content-grid">
        <section className="main-column">
          <div className="intro-block">
            <p className="eyebrow">MESSPLATZ / VISUELL + AKUSTISCH</p>
            <h2>Dein Moment.<br /><span>In Millisekunden.</span></h2>
            <p>Wähle deine Reaktionstaste und einen Test. Reagiere nach dem Signal mit der gewählten Taste oder der Schaltfläche.</p>
          </div>

          <section className="panel participant-panel" aria-labelledby="participant-title">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">TEILNEHMENDE PERSON</p>
                <h3 id="participant-title">Teilnehmerprofil</h3>
              </div>
              <span className="step-indicator">01</span>
            </div>
            {participants.length > 0 && (
              <label className="profile-picker">
                Gespeichertes Profil
                <select disabled={isActive} onChange={selectProfile} value={selectedProfileId}>
                  <option value="">Neue Person</option>
                  {participants.map((person) => (
                    <option key={usernameKey(person.participantName)} value={usernameKey(person.participantName)}>
                      {person.participantName}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="field-row">
              <label>
                Benutzername <span className="required">*</span>
                <input
                  autoComplete="off"
                  disabled={isActive || Boolean(selectedProfile)}
                  maxLength={120}
                  onChange={(event) => {
                    setParticipantName(event.target.value);
                  }}
                  placeholder="Eindeutiger Benutzername"
                  value={selectedProfile?.participantName || participantName}
                />
              </label>
              <label>
                Alter in Jahren <span className="required">*</span>
                <input type="number" min="1" max="120" step="1" required
                  disabled={isActive || selectedProfile?.age != null}
                  value={selectedProfile?.age ?? participantAge}
                  onChange={(event) => setParticipantAge(event.target.value)} />
              </label>

            </div>
            <p className="field-hint">Benutzername und Alter sind erforderlich. Für weitere Durchgänge ein gespeichertes Profil auswählen.</p>
          </section>

          <section className="panel test-panel" aria-labelledby="test-title">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">TESTART</p>
                <h3 id="test-title">Reiz auswählen</h3>
              </div>
              <span className="step-indicator">02</span>
            </div>
            <div className="field-row response-key-options">
              <label>
                Reaktionstaste
                <select disabled={isActive} value={responseKeyMode}
                  onChange={(event) => { setResponseKeyMode(event.target.value); setError(''); }}>
                  <option value="space">Leertaste (Standard)</option>
                  <option value="custom">Custom</option>
                </select>
              </label>
              {responseKeyMode === 'custom' && (
                <label>
                  Eigene Taste
                  <input readOnly disabled={isActive} value={customResponseKey?.label || ''}
                    placeholder="Hier klicken und Taste drücken"
                    aria-describedby="response-key-hint"
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === 'Tab') return;
                      event.preventDefault();
                      if (event.key === 'Backspace' || event.key === 'Delete') {
                        setCustomResponseKey(null);
                        return;
                      }
                      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
                      if (event.code && (event.key.length === 1 || ['Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key))) {
                        setCustomResponseKey({ code: event.code, label: event.code === 'Space' ? 'Leertaste' : event.key });
                        setError('');
                      }
                    }} />
                </label>
              )}
            </div>
            <p id="response-key-hint" className="field-hint response-key-hint">Bei Custom das Feld anklicken und eine Taste drücken, zum Beispiel A. Die Auswahl gilt für beide Testarten.</p>
            <div className="test-options">
              <button
                aria-pressed={testType === 'visual'}
                className={`test-option ${testType === 'visual' ? 'selected' : ''}`}
                disabled={isActive}
                onClick={() => setTestType('visual')}
                type="button"
              >
                <span className="option-icon visual-icon" aria-hidden="true">◉</span>
                <span><strong>Visuell</strong><small>Auf ein grünes Signal reagieren</small></span>
                <span className="radio-dot" />
              </button>
              <button
                aria-pressed={testType === 'audio'}
                className={`test-option ${testType === 'audio' ? 'selected' : ''}`}
                disabled={isActive}
                onClick={() => setTestType('audio')}
                type="button"
              >
                <span className="option-icon audio-icon" aria-hidden="true">♫</span>
                <span><strong>Akustisch</strong><small>Auf einen kurzen Ton reagieren</small></span>
                <span className="radio-dot" />
              </button>
            </div>

            <div className={`reaction-stage ${cueActive ? 'stage-cue' : ''}`}>
              {phase === 'idle' && <span className="stage-copy">Starte den Durchgang, wenn du bereit bist.</span>}
              {phase === 'waiting' && testType === 'visual' && <span className="stage-copy"><span className="pulse-dot" /> Warte auf das Signal …</span>}
              {phase === 'signal' && testType === 'visual' && <span className="stage-cue-text">JETZT!</span>}
              {['waiting', 'signal'].includes(phase) && testType === 'audio' && <span className="stage-copy">Auf den Ton warten und mit {activeResponseKeyRef.current.label} oder Schaltfläche reagieren.</span>}
              {phase === 'saving' && <span className="stage-copy">Ergebnis wird gespeichert …</span>}
              {phase === 'done' && <span className="stage-copy success-copy">Durchgang gespeichert.</span>}
              {phase === 'save-error' && <span className="stage-copy error-copy">Ergebnis noch nicht gespeichert.</span>}
            </div>

            <div className="action-row">
              {phase === 'idle' || phase === 'done' ? (
                <button className="primary-button" onClick={startTest} type="button">
                  <span aria-hidden="true">▶</span> Durchgang starten
                </button>
              ) : null}
              {phase === 'waiting' && testType === 'visual' ? (
                <button className="secondary-button" onClick={cancelTest} type="button">Abbrechen</button>
              ) : null}
              {phase === 'signal' && testType === 'visual' ? (
                <button className="response-button" onClick={saveResponse} type="button">Jetzt reagieren · {activeResponseKeyRef.current.label}</button>
              ) : null}
              {testType === 'audio' && ['waiting', 'signal'].includes(phase) && (
                <>
                  <button className="audio-response-button" type="button" onClick={() => {
                    if (phaseRef.current === 'signal') saveResponse();
                    else { window.clearTimeout(timerRef.current); stimulusAtRef.current = null; transitionTo('idle'); setError('Zu früh reagiert. Bitte erneut starten.'); }
                  }}>Reagieren · {activeResponseKeyRef.current.label}</button>
                  <button className="secondary-button" type="button" onClick={cancelTest}>Abbrechen</button>
                </>
              )}
              {phase === 'save-error' ? (
                <>
                  <button className="primary-button" onClick={retrySave} type="button">Speichern</button>
                  <button className="secondary-button" onClick={repeatMeasurement} type="button">Erneut messen</button>
                </>
              ) : null}
              {latestResult && phase === 'done' ? (
                <div className="result-chip"><span>Reaktionszeit</span><strong>{formatMs(latestResult.reactionTimeMs)}</strong></div>
              ) : null}
            </div>
            {error && <p className="notice error-notice" role="alert">{error}</p>}
            {!isAudioReady && <p className="notice">Bitte prüfe, ob ein Audioausgabegerät angeschlossen und aktiviert ist.</p>}
          </section>

          <section className="panel stats-panel" aria-labelledby="stats-title">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">BISHERIGE DURCHGÄNGE</p>
                <h3 id="stats-title">Statistik für den Benutzernamen</h3>
              </div>
            </div>
            <p className="field-hint">Standardabweichung der Stichprobe (n − 1), ab zwei Messungen. Andere Personen: alle lokal gespeicherten Messungen anderer Benutzernamen, getrennt nach Testart.</p>
            <div className="statistics-grid">
              {statistics.map(({ key, label, own, others }) => (
                <div key={key}>
                  <h4>{label}</h4>
                  {[['Ausgewählte Person', own], ['Andere Personen', others]].map(([title, stat]) => (
                    <div className="statistics-group" key={title}>
                      <strong>{title}</strong>
                      <dl>
                        <div><dt>Anzahl</dt><dd>{stat.count}</dd></div>
                        <div><dt>Durchschnitt</dt><dd>{stat.mean == null ? '—' : formatMs(stat.mean)}</dd></div>
                        <div><dt>Standardabweichung</dt><dd>{stat.standardDeviation == null ? '—' : formatMs(stat.standardDeviation)}</dd></div>
                      </dl>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        </section>

        <aside className="side-column">
          <section className="panel device-panel" aria-labelledby="device-title">
            <div className="panel-heading compact-heading">
              <div>
                <p className="eyebrow">SYSTEMINFORMATION</p>
                <h3 id="device-title">Messumgebung</h3>
              </div>
              <span className="device-icon" aria-hidden="true">▣</span>
            </div>
            {device ? (
              <dl className="device-list">
                <div><dt>Betriebssystem</dt><dd>{device.operatingSystem}</dd></div>
                <div><dt>Prozessor</dt><dd>{device.cpuModel}</dd></div>
                <div><dt>Gemeldeter CPU-Takt</dt><dd>{device.cpuSpeedMhz ? `${device.cpuSpeedMhz} MHz` : 'Nicht verfügbar'}</dd></div>
                <div><dt>Logische Kerne</dt><dd>{device.logicalCores}</dd></div>
                <div><dt>Arbeitsspeicher</dt><dd>{device.memoryGb} GB</dd></div>
                <div><dt>Bildschirm</dt><dd>{device.displayWidth} × {device.displayHeight}</dd></div>
                <div><dt>Bildschirmfrequenz</dt><dd>{device.displayRefreshRateHz ? `${device.displayRefreshRateHz} Hz` : 'Nicht verfügbar'}</dd></div>
                <div><dt>Nominales Bildintervall</dt><dd>{device.nominalFrameIntervalMs ? `${device.nominalFrameIntervalMs} ms` : 'Nicht verfügbar'}</dd></div>
                <div><dt>Audioverzögerung</dt><dd>{device.audioLatency}</dd></div>
              </dl>
            ) : <p className="empty-state">Geräteinformationen werden geladen …</p>}
            <div className="timing-note">
              <span className="info-icon">i</span>
              <p>Die Gerätewerte helfen, den Test einzuordnen. Sie sind keine externe Kalibrierung und werden nicht von der gemessenen Reaktionszeit abgezogen.</p>
            </div>
          </section>

        </aside>
      </div>
      <footer className="footer-note">Erste Projektversion · Zeitwerte sind nicht extern kalibriert</footer>
    </main>
  );
}
