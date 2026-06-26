import React, { useState, useEffect, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet,
  StatusBar, Modal, NativeEventEmitter, NativeModules, Alert,
  Platform, AppState,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, { Circle } from 'react-native-svg';

const { VpnModule } = NativeModules;
const vpnEvents = VpnModule ? new NativeEventEmitter(VpnModule) : null;

// ── Design tokens ──────────────────────────────────────────────────────────────
const C = {
  bg: '#0C0D10', surface: '#13151C', card: '#191C26', border: '#22263A',
  muted: '#353A52', dim: '#5A6080', text: '#C4C9DC', hi: '#EDF0FB',
  amber: '#F0A500', amberLo: 'rgba(240,165,0,0.12)',
  green: '#3EC97A', greenLo: 'rgba(62,201,122,0.12)',
  red: '#E05C5C', redLo: 'rgba(224,92,92,0.12)',
  blue: '#5B8DEF', blueLo: 'rgba(91,141,239,0.12)',
};

const MONO = Platform.OS === 'ios' ? 'Courier' : 'monospace';

const DEFAULT_VITAL_SITES = [
  'zoom.us', 'meet.google.com', 'teams.microsoft.com',
  'gmail.com', 'calendar.google.com', 'outlook.com',
];

const YT_STUDY_DOMAINS = ['youtube.com', 'googlevideo.com', 'ytimg.com'];

// ── Sub-components ─────────────────────────────────────────────────────────────
function Ring({ remaining, total, size = 160, color = C.amber, state }: any) {
  const r = (size - 14) / 2;
  const circ = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, remaining / total) : 0;
  const offset = circ * frac;
  const mm = Math.floor(remaining / 60).toString().padStart(2, '0');
  const ss = (remaining % 60).toString().padStart(2, '0');
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={C.border} strokeWidth={7} />
        <Circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color}
          strokeWidth={7} strokeLinecap="round"
          strokeDasharray={circ} strokeDashoffset={circ - offset} />
      </Svg>
      <Text style={s.ringTime}>{mm}:{ss}</Text>
      <Text style={s.ringState}>{state}</Text>
    </View>
  );
}

function Chip({ label, type, onRemove }: any) {
  return (
    <TouchableOpacity onPress={onRemove}
      style={[s.chip, type === 'blocked' ? s.chipBlocked : type === 'vital' ? s.chipVital : s.chipAllowed]}>
      <Text style={[s.chipTxt, { color: type === 'blocked' ? C.red : type === 'vital' ? C.blue : C.green }]}>
        {type === 'vital' ? '★' : '●'} {label}
      </Text>
    </TouchableOpacity>
  );
}

function TabBar({ active, onChange }: any) {
  const tabs = [
    { id: 'focus', label: 'Focus' },
    { id: 'history', label: 'History' },
    { id: 'settings', label: 'Settings' },
  ];
  return (
    <View style={s.tabBar}>
      {tabs.map(t => (
        <TouchableOpacity key={t.id} style={[s.tab, active === t.id && s.tabActive]}
          onPress={() => onChange(t.id)}>
          <Text style={[s.tabTxt, { color: active === t.id ? C.amber : C.dim }]}>{t.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ── Main ───────────────────────────────────────────────────────────────────────
export default function App() {
  // Goal & analysis
  const [goal, setGoal] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [aiResult, setAiResult] = useState<any>(null);
  const [manualMode, setManualMode] = useState(false);

  // API key
  const [apiKey, setApiKey] = useState('');
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');

  // Block/allow lists
  const [blocked, setBlocked] = useState<string[]>([]);
  const [allowed, setAllowed] = useState<string[]>([]);
  const [extraBlock, setExtraBlock] = useState('');
  const [extraAllow, setExtraAllow] = useState('');

  // YouTube Study Mode
  const [ytStudyMode, setYtStudyMode] = useState(false);

  // Vital sites (always allowed even during sessions)
  const [vitalSites, setVitalSites] = useState<string[]>(DEFAULT_VITAL_SITES);
  const [vitalInput, setVitalInput] = useState('');

  // Session timer
  const [sessionActive, setSessionActive] = useState(false);
  const [onBreak, setOnBreak] = useState(false);
  const [durSecs, setDurSecs] = useState(25 * 60);
  const [remaining, setRemaining] = useState(25 * 60);
  const [breakRemaining, setBreakRemaining] = useState(0);
  const [brkInterval, setBrkInterval] = useState(25);
  const [brkDur, setBrkDur] = useState(5);
  const [secsUntilBreak, setSecsUntilBreak] = useState(25 * 60);
  const [selectedDur, setSelectedDur] = useState(25);

  // Modals
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [showBreakModal, setShowBreakModal] = useState(false);
  const [blockedDomain, setBlockedDomain] = useState('');
  const [blockLog, setBlockLog] = useState<any[]>([]);

  // Session history
  const [sessionHistory, setSessionHistory] = useState<any[]>([]);
  const [currentGoal, setCurrentGoal] = useState('');

  // Stats
  const [statSess, setStatSess] = useState(0);
  const [statMin, setStatMin] = useState(0);
  const [statBlkCount, setStatBlkCount] = useState(0);

  // Navigation
  const [activeTab, setActiveTab] = useState<'focus' | 'history' | 'settings'>('focus');

  // Refs for timer
  const tickerRef = useRef<any>(null);
  const breakTickerRef = useRef<any>(null);
  const secsUntilBreakRef = useRef(25 * 60);
  const remainingRef = useRef(25 * 60);
  const durRef = useRef(25 * 60);
  const brkDurRef = useRef(5);
  const brkIntervalRef = useRef(25);
  const onBreakRef = useRef(false);
  const sessionRef = useRef(false);

  // ── Boot ────────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      const k = await AsyncStorage.getItem('dw_api_key');
      if (k) setApiKey(k);

      const storedVital = await AsyncStorage.getItem('dw_vital');
      if (storedVital) setVitalSites(JSON.parse(storedVital));

      await loadStats();
      await loadHistory();

      // Request Device Admin on first run
      if (VpnModule) {
        const firstRun = await AsyncStorage.getItem('dw_admin_asked');
        if (!firstRun) {
          await AsyncStorage.setItem('dw_admin_asked', '1');
          setTimeout(() => VpnModule.requestDeviceAdmin(() => {}), 1500);
        }

        // Resume session if phone rebooted mid-session
        try {
          const persisted = await VpnModule.getPersistedSession();
          if (persisted?.active && persisted.remainingSeconds > 60) {
            const domains = persisted.blockedDomains
              ? persisted.blockedDomains.split(',').filter(Boolean)
              : [];
            if (domains.length > 0) {
              setBlocked(domains);
              setCurrentGoal(persisted.goal || '');
              setAiResult({ goalSummary: persisted.goal || 'Resumed session', rationale: '', block: domains, allow: [] });
              const secs = persisted.remainingSeconds;
              setDurSecs(secs);
              setRemaining(secs);
              remainingRef.current = secs;
              durRef.current = secs;
              startSessionInternal(domains, secs, persisted.goal || '');
            }
          }
        } catch (_) {}
      }
    })();

    // VPN block events
    if (vpnEvents) {
      const sub = vpnEvents.addListener('DomainBlocked', ({ domain }: any) => {
        addToLog(domain);
        setBlockedDomain(domain);
        setShowBlockModal(true);
        setTimeout(() => setShowBlockModal(false), 4000);
      });
      return () => sub.remove();
    }
  }, []);

  useEffect(() => { remainingRef.current = remaining; }, [remaining]);
  useEffect(() => { sessionRef.current = sessionActive; }, [sessionActive]);
  useEffect(() => { onBreakRef.current = onBreak; }, [onBreak]);
  useEffect(() => { durRef.current = durSecs; }, [durSecs]);
  useEffect(() => { brkDurRef.current = brkDur; }, [brkDur]);
  useEffect(() => { brkIntervalRef.current = brkInterval; }, [brkInterval]);

  // ── Analyze ─────────────────────────────────────────────────────────────────
  const analyzeGoal = async () => {
    if (!goal.trim()) { Alert.alert('Add a goal', 'Describe what you want to achieve.'); return; }
    if (!apiKey) { setApiKeyInput(''); setShowApiKeyModal(true); return; }
    setAnalyzing(true);
    setCurrentGoal(goal.trim());

    const system = `You are a ruthless focus assistant. Given a goal, decide:
1. BLOCK: every distracting site/app — social, entertainment, news, anime, YouTube (unless study mode), gaming, messaging. Be aggressive. 15-30 domains.
2. ALLOW: only sites that directly help this specific goal. 3-10 domains.
Return ONLY valid JSON: {"goalSummary":"...","rationale":"...","block":["domain.com",...],"allow":["domain.com",...]}
No protocol, no www, no markdown fences.`;

    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-allow-browser': 'true',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6', max_tokens: 1000, system,
          messages: [{ role: 'user', content: `My goal: ${goal}` }],
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as any).error?.message || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const raw = data.content.map((b: any) => b.text || '').join('').replace(/```json|```/g, '').trim();
      const parsed = JSON.parse(raw);
      setAiResult(parsed);
      setBlocked(parsed.block || []);
      setAllowed(parsed.allow || []);
      setManualMode(false);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not analyze goal. Check your connection.');
    }
    setAnalyzing(false);
  };

  const enableManualMode = () => {
    if (!goal.trim()) { Alert.alert('Add a goal', 'Type your goal first so you know what you\'re blocking for.'); return; }
    setCurrentGoal(goal.trim());
    setAiResult({ goalSummary: goal.trim(), rationale: 'Manually curated block list.', block: [], allow: [] });
    setBlocked([]);
    setAllowed([]);
    setManualMode(true);
  };

  // ── YouTube Study Mode ───────────────────────────────────────────────────────
  const toggleYtStudyMode = (enable: boolean) => {
    setYtStudyMode(enable);
    if (enable) {
      // Remove YT domains from blocked, add to allowed
      setBlocked(b => b.filter(d => !YT_STUDY_DOMAINS.includes(d)));
      setAllowed(a => {
        const existing = new Set(a);
        YT_STUDY_DOMAINS.forEach(d => existing.add(d));
        return Array.from(existing);
      });
    } else {
      setAllowed(a => a.filter(d => !YT_STUDY_DOMAINS.includes(d)));
    }
  };

  // ── Session ─────────────────────────────────────────────────────────────────
  const startSession = async () => {
    if (blocked.length === 0) { Alert.alert('Nothing to block', 'Add sites to block first.'); return; }

    if (VpnModule) {
      const hasPermission = await VpnModule.checkVpnPermission();
      if (!hasPermission) {
        Alert.alert('VPN Permission', 'DeepWork needs VPN permission to block distractions.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Grant', onPress: async () => {
              try {
                // Remove vital sites from blocked list before starting
                const finalBlocked = blocked.filter(d => !vitalSites.includes(d));
                await VpnModule.startVpn(finalBlocked);
                startSessionInternal(finalBlocked, durRef.current, currentGoal);
              } catch (_) { }
            },
          },
        ]);
        return;
      }
    }

    const finalBlocked = blocked.filter(d => !vitalSites.includes(d));
    try {
      if (VpnModule) await VpnModule.startVpn(finalBlocked);
    } catch (e) { console.log('VPN error:', e); }
    startSessionInternal(finalBlocked, durRef.current, currentGoal);
  };

  const startSessionInternal = (domains: string[], secs: number, g: string) => {
    setSessionActive(true); sessionRef.current = true;
    setRemaining(secs); remainingRef.current = secs;
    setOnBreak(false); onBreakRef.current = false;
    const sUntilBrk = brkIntervalRef.current * 60;
    setSecsUntilBreak(sUntilBrk); secsUntilBreakRef.current = sUntilBrk;
    setBlockLog([]);

    if (VpnModule) {
      VpnModule.saveSessionState(domains, secs, g).catch(() => { });
    }

    tickerRef.current = setInterval(() => {
      if (onBreakRef.current) return;
      remainingRef.current--;
      secsUntilBreakRef.current--;
      setRemaining(r => r - 1);
      setSecsUntilBreak(r => r - 1);

      if (VpnModule && remainingRef.current % 30 === 0) {
        VpnModule.saveSessionState(domains, remainingRef.current, g).catch(() => { });
      }

      if (secsUntilBreakRef.current <= 0 && brkIntervalRef.current > 0 && remainingRef.current > 0) {
        triggerBreak();
        return;
      }
      if (remainingRef.current <= 0) completeSession(domains, g, secs);
    }, 1000);
  };

  const triggerBreak = () => {
    setOnBreak(true); onBreakRef.current = true;
    const brkSecs = brkDurRef.current * 60;
    setBreakRemaining(brkSecs);
    setShowBreakModal(true);
    breakTickerRef.current = setInterval(() => {
      setBreakRemaining(r => {
        if (r <= 1) { endBreak(); return 0; }
        return r - 1;
      });
    }, 1000);
  };

  const endBreak = () => {
    clearInterval(breakTickerRef.current);
    setOnBreak(false); onBreakRef.current = false;
    const newSecs = brkIntervalRef.current * 60;
    setSecsUntilBreak(newSecs); secsUntilBreakRef.current = newSecs;
    setShowBreakModal(false);
  };

  const completeSession = async (domains: string[], g: string, totalSecs: number) => {
    clearInterval(tickerRef.current);
    setSessionActive(false); sessionRef.current = false;
    if (VpnModule) {
      await VpnModule.stopVpn().catch(() => { });
      await VpnModule.clearSessionState().catch(() => { });
    }

    const mins = Math.round(totalSecs / 60);
    const newSess = statSess + 1;
    const newMin = statMin + mins;
    setStatSess(newSess);
    setStatMin(newMin);
    await AsyncStorage.setItem('dw_sess', String(newSess));
    await AsyncStorage.setItem('dw_min', String(newMin));

    // Save to history
    const entry = {
      id: Date.now(),
      goal: g,
      minutes: mins,
      blockedCount: domains.length,
      date: new Date().toLocaleDateString(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    const newHistory = [entry, ...sessionHistory].slice(0, 50);
    setSessionHistory(newHistory);
    await AsyncStorage.setItem('dw_history', JSON.stringify(newHistory));

    Alert.alert('Session Complete!', `You stayed focused for ${mins} minutes.`);
    setAiResult(null);
    setGoal('');
    setBlocked([]);
    setAllowed([]);
    setManualMode(false);
    setYtStudyMode(false);
  };

  // ── Log & stats ──────────────────────────────────────────────────────────────
  const addToLog = (domain: string) => {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setBlockLog(l => [{ domain, time, id: Date.now() }, ...l].slice(0, 30));
    setStatBlkCount(n => {
      const v = n + 1;
      AsyncStorage.setItem('dw_blk', String(v));
      return v;
    });
  };

  const loadStats = async () => {
    const [s, m, b] = await Promise.all([
      AsyncStorage.getItem('dw_sess'),
      AsyncStorage.getItem('dw_min'),
      AsyncStorage.getItem('dw_blk'),
    ]);
    setStatSess(+s! || 0);
    setStatMin(+m! || 0);
    setStatBlkCount(+b! || 0);
  };

  const loadHistory = async () => {
    const raw = await AsyncStorage.getItem('dw_history');
    if (raw) setSessionHistory(JSON.parse(raw));
  };

  const saveVitalSites = async (sites: string[]) => {
    setVitalSites(sites);
    await AsyncStorage.setItem('dw_vital', JSON.stringify(sites));
  };

  // ── Derived ──────────────────────────────────────────────────────────────────
  const ringColor = onBreak ? C.blue : (remaining <= 0 ? C.green : C.amber);
  const ringState = !sessionActive ? 'waiting' : onBreak ? 'break' : remaining <= 0 ? 'done' : 'focusing';

  const durOptions = [
    { label: '25m', val: 25 }, { label: '45m', val: 45 },
    { label: '1h', val: 60 }, { label: '90m', val: 90 }, { label: '2h', val: 120 },
  ];
  const brkIntervalOptions = [
    { label: '20 min', val: 20 }, { label: '25 min', val: 25 },
    { label: '30 min', val: 30 }, { label: '45 min', val: 45 }, { label: 'None', val: 0 },
  ];
  const brkDurOptions = [
    { label: '3 min', val: 3 }, { label: '5 min', val: 5 },
    { label: '10 min', val: 10 }, { label: '15 min', val: 15 },
  ];

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={C.surface} />

      <View style={s.header}>
        <Text style={s.logo}>Deep<Text style={{ color: C.amber, fontStyle: 'italic' }}>Work</Text></Text>
        {sessionActive && (
          <View style={[s.pill, { borderColor: C.red, backgroundColor: C.redLo }]}>
            <Text style={[s.pillTxt, { color: C.red }]}>LOCKED</Text>
          </View>
        )}
      </View>

      {!sessionActive && <TabBar active={activeTab} onChange={setActiveTab} />}

      {/* ── FOCUS TAB ── */}
      {(activeTab === 'focus' || sessionActive) && (
        <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent} showsVerticalScrollIndicator={false}>

          <View style={s.ringWrap}>
            <Ring remaining={remaining} total={durSecs} color={ringColor} state={ringState} />
          </View>

          {sessionActive && currentGoal ? (
            <View style={[s.card, { marginBottom: 12 }]}>
              <Text style={s.cardLabel}>CURRENT GOAL</Text>
              <Text style={[s.bodyTxt, { color: C.hi }]}>{currentGoal}</Text>
              {brkInterval > 0 && (
                <Text style={[s.mono, { color: C.blue, marginTop: 6 }]}>
                  Next break in {Math.floor(secsUntilBreak / 60).toString().padStart(2, '0')}:{(secsUntilBreak % 60).toString().padStart(2, '0')}
                </Text>
              )}
            </View>
          ) : null}

          {!sessionActive && (
            <>
              <Text style={s.sectionLabel}>WHAT'S YOUR GOAL?</Text>
              <TextInput
                style={s.textarea}
                multiline
                placeholder="e.g. Study for my biology exam, finish my React project…"
                placeholderTextColor={C.muted}
                value={goal}
                onChangeText={setGoal}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity style={[s.btn, { flex: 1 }, analyzing && s.btnDisabled]}
                  onPress={analyzeGoal} disabled={analyzing}>
                  <Text style={s.btnTxt}>{analyzing ? 'Analyzing…' : 'AI Analyze'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border }]}
                  onPress={enableManualMode}>
                  <Text style={[s.btnTxt, { color: C.text }]}>Build manually</Text>
                </TouchableOpacity>
              </View>
              {analyzing && (
                <Text style={[s.mono, { color: C.dim, textAlign: 'center', marginTop: 8, fontStyle: 'italic' }]}>
                  AI is deciding what to eliminate…
                </Text>
              )}
            </>
          )}

          {aiResult && !sessionActive && (
            <View style={s.card}>
              <Text style={s.aiTitle}>{aiResult.goalSummary}</Text>
              {aiResult.rationale ? (
                <Text style={[s.bodyTxt, { borderLeftWidth: 2, borderLeftColor: C.amber, paddingLeft: 12 }]}>
                  {aiResult.rationale}
                </Text>
              ) : null}

              {/* YouTube Study Mode */}
              <TouchableOpacity
                style={[s.toggleRow, ytStudyMode && { borderColor: C.blue, backgroundColor: C.blueLo }]}
                onPress={() => toggleYtStudyMode(!ytStudyMode)}>
                <Text style={[s.toggleLabel, { color: ytStudyMode ? C.blue : C.dim }]}>
                  {ytStudyMode ? '▶ YouTube Study Mode ON' : '▶ YouTube Study Mode'}
                </Text>
                <Text style={[s.mono, { fontSize: 10, color: ytStudyMode ? C.blue : C.muted }]}>
                  {ytStudyMode ? 'YouTube allowed for study' : 'blocks YouTube entirely'}
                </Text>
              </TouchableOpacity>

              <Text style={s.cardLabel}>BLOCKED — tap to remove</Text>
              <View style={s.chipRow}>
                {blocked.map(d => <Chip key={d} label={d} type="blocked" onRemove={() => setBlocked(b => b.filter(x => x !== d))} />)}
              </View>
              <View style={s.addRow}>
                <TextInput style={s.addInput} placeholder="Add site to block…" placeholderTextColor={C.muted}
                  value={extraBlock} onChangeText={setExtraBlock} autoCapitalize="none" />
                <TouchableOpacity style={s.addBtnRed} onPress={() => {
                  const v = extraBlock.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
                  if (v && v.includes('.')) { setBlocked(b => [...new Set([...b, v])]); setExtraBlock(''); }
                }}><Text style={{ color: C.red, fontWeight: '600' }}>+ Block</Text></TouchableOpacity>
              </View>

              <Text style={[s.cardLabel, { marginTop: 10 }]}>ALLOWED — helps your goal</Text>
              <View style={s.chipRow}>
                {allowed.map(d => <Chip key={d} label={d} type="allowed" onRemove={() => setAllowed(a => a.filter(x => x !== d))} />)}
              </View>
              <View style={s.addRow}>
                <TextInput style={s.addInput} placeholder="Allow a site…" placeholderTextColor={C.muted}
                  value={extraAllow} onChangeText={setExtraAllow} autoCapitalize="none" />
                <TouchableOpacity style={s.addBtnGreen} onPress={() => {
                  const v = extraAllow.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
                  if (v && v.includes('.')) { setAllowed(a => [...new Set([...a, v])]); setExtraAllow(''); }
                }}><Text style={{ color: C.green, fontWeight: '600' }}>+ Allow</Text></TouchableOpacity>
              </View>
            </View>
          )}

          {aiResult && !sessionActive && (
            <View style={s.card}>
              <View style={s.row}>
                <Text style={[s.bodyTxt, { color: C.hi, fontWeight: '600' }]}>Configure session</Text>
                <Text style={s.mono}>{blocked.length} blocked</Text>
              </View>

              <Text style={[s.cardLabel, { marginTop: 12 }]}>SESSION LENGTH</Text>
              <View style={s.chipRow}>
                {durOptions.map(o => (
                  <TouchableOpacity key={o.val} style={[s.durChip, selectedDur === o.val && s.durChipSel]}
                    onPress={() => { setSelectedDur(o.val); setDurSecs(o.val * 60); setRemaining(o.val * 60); }}>
                    <Text style={[s.durChipTxt, { color: selectedDur === o.val ? C.amber : C.dim }]}>{o.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={[s.cardLabel, { marginTop: 12 }]}>BREAK EVERY</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={s.chipRow}>
                  {brkIntervalOptions.map(o => (
                    <TouchableOpacity key={o.val} style={[s.durChip, brkInterval === o.val && s.durChipSel]}
                      onPress={() => setBrkInterval(o.val)}>
                      <Text style={[s.durChipTxt, { color: brkInterval === o.val ? C.amber : C.dim }]}>{o.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              {brkInterval > 0 && (
                <>
                  <Text style={[s.cardLabel, { marginTop: 10 }]}>BREAK DURATION</Text>
                  <View style={s.chipRow}>
                    {brkDurOptions.map(o => (
                      <TouchableOpacity key={o.val} style={[s.durChip, brkDur === o.val && s.durChipSel]}
                        onPress={() => setBrkDur(o.val)}>
                        <Text style={[s.durChipTxt, { color: brkDur === o.val ? C.amber : C.dim }]}>{o.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}

              <TouchableOpacity style={[s.btn, { marginTop: 14 }]} onPress={startSession}>
                <Text style={s.btnTxt}>Lock in & start →</Text>
              </TouchableOpacity>
              <Text style={[s.mono, { color: C.dim, textAlign: 'center', marginTop: 8, fontSize: 11 }]}>
                Once started, the session cannot be ended. No exceptions.
              </Text>
            </View>
          )}

          {blockLog.length > 0 && (
            <View style={s.card}>
              <Text style={s.cardLabel}>BLOCK LOG</Text>
              {blockLog.slice(0, 8).map(item => (
                <View key={item.id} style={s.logItem}>
                  <Text style={{ fontSize: 13 }}>🚫</Text>
                  <Text style={[s.mono, { color: C.red, flex: 1 }]}>{item.domain}</Text>
                  <Text style={[s.mono, { color: C.dim, fontSize: 11 }]}>{item.time}</Text>
                </View>
              ))}
            </View>
          )}

          <View style={s.statsRow}>
            {([['Sessions', statSess], ['Min focused', statMin], ['Blocked', statBlkCount]] as [string, number][]).map(([lbl, val]) => (
              <View key={lbl} style={s.statCard}>
                <Text style={s.statVal}>{val}</Text>
                <Text style={s.statLbl}>{lbl}</Text>
              </View>
            ))}
          </View>

        </ScrollView>
      )}

      {/* ── HISTORY TAB ── */}
      {activeTab === 'history' && !sessionActive && (
        <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent}>
          <Text style={s.sectionLabel}>SESSION HISTORY</Text>
          {sessionHistory.length === 0 ? (
            <View style={[s.card, { alignItems: 'center', paddingVertical: 32 }]}>
              <Text style={[s.mono, { color: C.dim }]}>No sessions yet.</Text>
              <Text style={[s.mono, { color: C.muted, fontSize: 11, marginTop: 6 }]}>Complete a session to see it here.</Text>
            </View>
          ) : (
            sessionHistory.map(h => (
              <View key={h.id} style={s.histCard}>
                <View style={s.row}>
                  <Text style={[s.bodyTxt, { color: C.hi, fontWeight: '600', flex: 1 }]} numberOfLines={2}>{h.goal}</Text>
                  <Text style={[s.mono, { color: C.amber, fontSize: 13 }]}>{h.minutes}m</Text>
                </View>
                <View style={[s.row, { marginTop: 6 }]}>
                  <Text style={[s.mono, { color: C.dim, fontSize: 11 }]}>{h.date} · {h.time}</Text>
                  <Text style={[s.mono, { color: C.red, fontSize: 11 }]}>{h.blockedCount} blocked</Text>
                </View>
              </View>
            ))
          )}
        </ScrollView>
      )}

      {/* ── SETTINGS TAB ── */}
      {activeTab === 'settings' && !sessionActive && (
        <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent}>

          <Text style={s.sectionLabel}>API KEY</Text>
          <View style={s.card}>
            <Text style={[s.bodyTxt, { color: C.hi }]}>Anthropic API Key</Text>
            <Text style={[s.mono, { color: C.dim, fontSize: 11, marginBottom: 8 }]}>
              {apiKey ? `sk-ant-…${apiKey.slice(-6)}` : 'Not set — AI analysis disabled'}
            </Text>
            <TouchableOpacity style={s.btn} onPress={() => { setApiKeyInput(apiKey); setShowApiKeyModal(true); }}>
              <Text style={s.btnTxt}>{apiKey ? 'Update key' : 'Add API key'}</Text>
            </TouchableOpacity>
          </View>

          <Text style={[s.sectionLabel, { marginTop: 16 }]}>VITAL SITES</Text>
          <View style={s.card}>
            <Text style={[s.bodyTxt, { color: C.dim, marginBottom: 8 }]}>
              Always allowed, even during a session.
            </Text>
            <View style={s.chipRow}>
              {vitalSites.map(d => (
                <Chip key={d} label={d} type="vital"
                  onRemove={() => saveVitalSites(vitalSites.filter(x => x !== d))} />
              ))}
            </View>
            <View style={[s.addRow, { marginTop: 10 }]}>
              <TextInput style={s.addInput} placeholder="Add vital site…" placeholderTextColor={C.muted}
                value={vitalInput} onChangeText={setVitalInput} autoCapitalize="none" />
              <TouchableOpacity style={[s.addBtnGreen, { borderColor: C.blue, backgroundColor: C.blueLo }]} onPress={() => {
                const v = vitalInput.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
                if (v && v.includes('.') && !vitalSites.includes(v)) {
                  saveVitalSites([...vitalSites, v]);
                  setVitalInput('');
                }
              }}>
                <Text style={{ color: C.blue, fontWeight: '600' }}>+ Add</Text>
              </TouchableOpacity>
            </View>
          </View>

          <Text style={[s.sectionLabel, { marginTop: 16 }]}>PROTECTION</Text>
          <View style={s.card}>
            <TouchableOpacity style={s.settingRow} onPress={() => {
              if (VpnModule) VpnModule.requestDeviceAdmin().catch(() => { });
            }}>
              <View style={{ flex: 1 }}>
                <Text style={[s.bodyTxt, { color: C.hi }]}>Device Admin</Text>
                <Text style={[s.mono, { color: C.dim, fontSize: 11 }]}>Prevents uninstall during sessions</Text>
              </View>
              <Text style={[s.mono, { color: C.amber }]}>Enable →</Text>
            </TouchableOpacity>
          </View>

        </ScrollView>
      )}

      {/* ── API Key Modal ── */}
      <Modal visible={showApiKeyModal} transparent animationType="fade">
        <View style={s.modalBg}>
          <View style={[s.modalCard, { gap: 14 }]}>
            <Text style={s.modalTitle}>API Key</Text>
            <Text style={[s.bodyTxt, { textAlign: 'center', maxWidth: 280 }]}>
              Your Anthropic key — stays on this device.
            </Text>
            <TextInput
              style={[s.textarea, { minHeight: 0 }]}
              placeholder="sk-ant-api03-…"
              placeholderTextColor={C.muted}
              value={apiKeyInput}
              onChangeText={setApiKeyInput}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <Text style={[s.mono, { color: C.dim, fontSize: 10, textAlign: 'center' }]}>
              Get yours at console.anthropic.com
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: C.card, borderWidth: 1, borderColor: C.border }]}
                onPress={() => setShowApiKeyModal(false)}>
                <Text style={[s.btnTxt, { color: C.text }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.btn, { flex: 1 }]} onPress={async () => {
                const k = apiKeyInput.trim();
                if (!k) return;
                await AsyncStorage.setItem('dw_api_key', k);
                setApiKey(k);
                setShowApiKeyModal(false);
              }}>
                <Text style={s.btnTxt}>Save key</Text>
              </TouchableOpacity>
            </View>
            {apiKey ? (
              <TouchableOpacity onPress={async () => {
                await AsyncStorage.removeItem('dw_api_key');
                setApiKey('');
                setShowApiKeyModal(false);
              }}>
                <Text style={[s.mono, { color: C.red, fontSize: 11, textAlign: 'center' }]}>Remove key</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* ── Block Modal ── */}
      <Modal visible={showBlockModal} transparent animationType="fade">
        <View style={s.modalBg}>
          <View style={s.modalCard}>
            <Text style={{ fontSize: 44 }}>🚫</Text>
            <Text style={s.modalTitle}>Blocked</Text>
            <View style={s.domainBadge}>
              <Text style={[s.mono, { color: C.red }]}>{blockedDomain}</Text>
            </View>
            <Text style={[s.bodyTxt, { textAlign: 'center', maxWidth: 280 }]}>
              You're supposed to be: "{currentGoal}"
            </Text>
            <Text style={[s.mono, { color: C.dim, fontSize: 11, marginTop: 6 }]}>Closes automatically</Text>
          </View>
        </View>
      </Modal>

      {/* ── Break Modal ── */}
      <Modal visible={showBreakModal} transparent animationType="fade">
        <View style={[s.modalBg, { backgroundColor: 'rgba(8,10,20,0.98)' }]}>
          <View style={[s.modalCard, { gap: 16 }]}>
            <Text style={{ fontSize: 40 }}>🌿</Text>
            <Text style={s.modalTitle}>Break time</Text>
            <Text style={[s.bodyTxt, { textAlign: 'center', maxWidth: 280 }]}>
              Step away. Stretch, breathe, hydrate.
            </Text>
            <Ring remaining={breakRemaining} total={brkDur * 60} size={120} color={C.blue} state="rest" />
            <Text style={[s.mono, { color: C.dim, fontSize: 11 }]}>Session resumes automatically.</Text>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  header: { flexDirection: 'row', alignItems: 'center', padding: 16, paddingTop: 20, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.border },
  logo: { fontSize: 20, color: C.hi, fontWeight: '700', flex: 1 },
  pill: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 4 },
  pillTxt: { fontSize: 11, fontFamily: MONO },
  tabBar: { flexDirection: 'row', backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.border },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center' },
  tabActive: { borderBottomWidth: 2, borderBottomColor: C.amber },
  tabTxt: { fontFamily: MONO, fontSize: 11, letterSpacing: 1, textTransform: 'uppercase' },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 40 },
  ringWrap: { alignItems: 'center', paddingVertical: 8 },
  sectionLabel: { fontFamily: MONO, fontSize: 10, letterSpacing: 1.4, color: C.dim, marginBottom: 8 },
  textarea: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 14, color: C.hi, fontSize: 15, minHeight: 90, textAlignVertical: 'top', marginBottom: 10 },
  btn: { backgroundColor: C.amber, borderRadius: 10, padding: 14, alignItems: 'center' },
  btnDisabled: { opacity: 0.4 },
  btnTxt: { color: '#0C0D10', fontWeight: '700', fontSize: 15 },
  card: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 14, padding: 16, gap: 8 },
  histCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 14, marginBottom: 2 },
  cardLabel: { fontFamily: MONO, fontSize: 10, letterSpacing: 1, color: C.dim, textTransform: 'uppercase' },
  aiTitle: { fontSize: 18, color: C.hi, fontWeight: '600', lineHeight: 24 },
  bodyTxt: { fontSize: 13, color: C.dim, lineHeight: 20 },
  mono: { fontFamily: MONO, fontSize: 12, color: C.dim },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  chip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4 },
  chipBlocked: { backgroundColor: C.redLo, borderColor: C.red },
  chipAllowed: { backgroundColor: C.greenLo, borderColor: C.green },
  chipVital: { backgroundColor: C.blueLo, borderColor: C.blue },
  chipTxt: { fontSize: 12, fontFamily: MONO },
  addRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  addInput: { flex: 1, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, color: C.hi, fontFamily: MONO, fontSize: 12 },
  addBtnRed: { backgroundColor: C.redLo, borderWidth: 1, borderColor: C.red, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, justifyContent: 'center' },
  addBtnGreen: { backgroundColor: C.greenLo, borderWidth: 1, borderColor: C.green, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  durChip: { borderWidth: 1, borderColor: C.border, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 6 },
  durChipSel: { borderColor: C.amber, backgroundColor: C.amberLo },
  durChipTxt: { fontSize: 13 },
  logItem: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: C.border },
  statsRow: { flexDirection: 'row', gap: 8 },
  statCard: { flex: 1, backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12, alignItems: 'center' },
  statVal: { fontFamily: MONO, fontSize: 22, color: C.hi, fontWeight: '500' },
  statLbl: { fontSize: 10, color: C.dim, marginTop: 3, fontFamily: MONO, textTransform: 'uppercase', letterSpacing: 0.8 },
  ringTime: { fontFamily: MONO, fontSize: 36, fontWeight: '500', color: C.hi, letterSpacing: -1 },
  ringState: { fontFamily: MONO, fontSize: 10, color: C.dim, textTransform: 'uppercase', letterSpacing: 1, marginTop: 4 },
  modalBg: { flex: 1, backgroundColor: 'rgba(10,11,15,0.96)', alignItems: 'center', justifyContent: 'center', padding: 32 },
  modalCard: { backgroundColor: C.card, borderWidth: 1, borderColor: C.border, borderRadius: 20, padding: 28, alignItems: 'center', gap: 12, width: '100%', maxWidth: 340 },
  modalTitle: { fontSize: 26, color: C.hi, fontWeight: '700' },
  domainBadge: { backgroundColor: C.redLo, borderWidth: 1, borderColor: C.red, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 7 },
  toggleRow: { borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12, gap: 4 },
  toggleLabel: { fontWeight: '600', fontSize: 13 },
  settingRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
});
