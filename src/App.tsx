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
  purple: '#A78BFA', purpleLo: 'rgba(167,139,250,0.12)',
};
const MONO = Platform.OS === 'ios' ? 'Courier' : 'monospace';

// ── Constants ──────────────────────────────────────────────────────────────────
const DEFAULT_VITAL_SITES = [
  'zoom.us', 'meet.google.com', 'teams.microsoft.com',
  'gmail.com', 'calendar.google.com', 'outlook.com',
];

const YT_STUDY_DOMAINS = ['youtube.com', 'googlevideo.com', 'ytimg.com'];

const PRESETS: Record<string, string[]> = {
  'No Social': [
    'instagram.com', 'twitter.com', 'x.com', 'facebook.com', 'tiktok.com',
    'snapchat.com', 'reddit.com', 'pinterest.com', 'tumblr.com', 'discord.com',
    'whatsapp.com', 'telegram.org', 'threads.net', 'linkedin.com',
  ],
  'No Entertainment': [
    'netflix.com', 'youtube.com', 'twitch.tv', 'hulu.com', 'disneyplus.com',
    'primevideo.com', 'spotify.com', 'soundcloud.com', 'crunchyroll.com',
    'funimation.com', 'dazn.com', 'espn.com',
  ],
  'No News': [
    'cnn.com', 'bbc.com', 'foxnews.com', 'nytimes.com', 'theguardian.com',
    'washingtonpost.com', 'nbcnews.com', 'abcnews.go.com', 'bloomberg.com',
    'reuters.com', 'apnews.com', 'news.ycombinator.com',
  ],
  'No Gaming': [
    'store.steampowered.com', 'epicgames.com', 'twitch.tv', 'discord.com',
    'roblox.com', 'minecraft.net', 'battlenet.com', 'ea.com', 'ubisoft.com',
  ],
};

// ── Components ─────────────────────────────────────────────────────────────────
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
  const colors: any = {
    blocked: { bg: C.redLo, border: C.red, text: C.red, dot: '●' },
    allowed: { bg: C.greenLo, border: C.green, text: C.green, dot: '●' },
    vital: { bg: C.blueLo, border: C.blue, text: C.blue, dot: '★' },
  };
  const c = colors[type] || colors.blocked;
  return (
    <TouchableOpacity onPress={onRemove}
      style={[s.chip, { backgroundColor: c.bg, borderColor: c.border }]}>
      <Text style={[s.chipTxt, { color: c.text }]}>{c.dot} {label}</Text>
    </TouchableOpacity>
  );
}

function TabBar({ active, onChange }: any) {
  return (
    <View style={s.tabBar}>
      {(['Focus', 'History', 'Settings'] as const).map(t => (
        <TouchableOpacity key={t} style={[s.tab, active === t.toLowerCase() && s.tabActive]}
          onPress={() => onChange(t.toLowerCase())}>
          <Text style={[s.tabTxt, { color: active === t.toLowerCase() ? C.amber : C.dim }]}>
            {t.toUpperCase()}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ── Main ───────────────────────────────────────────────────────────────────────
export default function App() {
  // Navigation
  const [activeTab, setActiveTab] = useState<'focus' | 'history' | 'settings'>('focus');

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

  // Modes
  const [ytStudyMode, setYtStudyMode] = useState(false);

  // Vital sites
  const [vitalSites, setVitalSites] = useState<string[]>(DEFAULT_VITAL_SITES);
  const [vitalInput, setVitalInput] = useState('');

  // Session
  const [sessionActive, setSessionActive] = useState(false);
  const [onBreak, setOnBreak] = useState(false);
  const [durSecs, setDurSecs] = useState(25 * 60);
  const [remaining, setRemaining] = useState(25 * 60);
  const [breakRemaining, setBreakRemaining] = useState(0);
  const [brkInterval, setBrkInterval] = useState(25);
  const [brkDur, setBrkDur] = useState(5);
  const [secsUntilBreak, setSecsUntilBreak] = useState(25 * 60);
  const [selectedDur, setSelectedDur] = useState(25);
  const [currentGoal, setCurrentGoal] = useState('');

  // Block log & modals
  const [blockLog, setBlockLog] = useState<any[]>([]);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [showBreakModal, setShowBreakModal] = useState(false);
  const [blockedDomain, setBlockedDomain] = useState('');

  // History & stats
  const [sessionHistory, setSessionHistory] = useState<any[]>([]);
  const [statSess, setStatSess] = useState(0);
  const [statMin, setStatMin] = useState(0);
  const [statBlkCount, setStatBlkCount] = useState(0);

  // Timer refs — wall-clock based for accuracy when backgrounded
  const tickerRef = useRef<any>(null);
  const breakTickerRef = useRef<any>(null);
  const sessionStartMsRef = useRef(0);  // Date.now() at session start
  const breakStartMsRef = useRef(0);    // Date.now() at break start
  const durRef = useRef(25 * 60);
  const brkDurRef = useRef(5);
  const brkIntervalRef = useRef(25);
  const lastBreakEndMsRef = useRef(0);  // tracks when to trigger next break
  const onBreakRef = useRef(false);
  const sessionRef = useRef(false);
  const sessionDomainsRef = useRef<string[]>([]);
  const sessionGoalRef = useRef('');

  // ── Boot ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      const k = await AsyncStorage.getItem('dw_api_key');
      if (k) setApiKey(k);

      const storedVital = await AsyncStorage.getItem('dw_vital');
      if (storedVital) setVitalSites(JSON.parse(storedVital));

      await loadStats();
      await loadHistory();

      if (VpnModule) {
        const firstRun = await AsyncStorage.getItem('dw_admin_asked');
        if (!firstRun) {
          await AsyncStorage.setItem('dw_admin_asked', '1');
          setTimeout(() => VpnModule.requestDeviceAdmin().catch(() => {}), 1500);
        }

        // Resume persisted session after reboot
        try {
          const p = await VpnModule.getPersistedSession();
          if (p?.active && p.remainingSeconds > 60) {
            const domains = p.blockedDomains ? p.blockedDomains.split(',').filter(Boolean) : [];
            if (domains.length > 0) {
              setBlocked(domains);
              setCurrentGoal(p.goal || '');
              setAiResult({ goalSummary: p.goal || 'Resumed session', rationale: '', block: domains, allow: [] });
              setDurSecs(p.remainingSeconds);
              setRemaining(p.remainingSeconds);
              durRef.current = p.remainingSeconds;
              startSessionInternal(domains, p.remainingSeconds, p.goal || '');
            }
          }
        } catch (_) {}
      }
    })();

    // VPN block events from native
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

  // Sync timer when app comes back from background
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && sessionRef.current && sessionStartMsRef.current > 0) {
        if (onBreakRef.current) {
          // Recalculate break remaining from wall clock
          const breakElapsed = Math.floor((Date.now() - breakStartMsRef.current) / 1000);
          const newBreakRem = Math.max(0, brkDurRef.current * 60 - breakElapsed);
          setBreakRemaining(newBreakRem);
          if (newBreakRem <= 0) endBreak();
        } else {
          // Recalculate session remaining from wall clock
          const elapsed = Math.floor((Date.now() - sessionStartMsRef.current) / 1000);
          const newRemaining = Math.max(0, durRef.current - elapsed);
          setRemaining(newRemaining);
          if (newRemaining <= 0) completeSession();
        }
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => { onBreakRef.current = onBreak; }, [onBreak]);

  // ── Analyze ───────────────────────────────────────────────────────────────
  const analyzeGoal = async () => {
    if (!goal.trim()) { Alert.alert('Add a goal', 'Describe what you want to achieve.'); return; }
    if (!apiKey) { setApiKeyInput(''); setShowApiKeyModal(true); return; }
    setAnalyzing(true);
    setCurrentGoal(goal.trim());

    const system = `You are a ruthless focus assistant. Given a goal, decide:
1. BLOCK: every distracting site/app — social, entertainment, news, anime, YouTube (unless study related), gaming, messaging. Be aggressive. 15-30 domains.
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
    if (!goal.trim()) { Alert.alert('Add a goal', 'Type your goal first.'); return; }
    setCurrentGoal(goal.trim());
    setAiResult({ goalSummary: goal.trim(), rationale: 'Manually curated block list.', block: [], allow: [] });
    setBlocked([]);
    setAllowed([]);
    setManualMode(true);
  };

  const applyPreset = (name: string) => {
    const domains = PRESETS[name] || [];
    setBlocked(b => [...new Set([...b, ...domains])]);
  };

  // ── YouTube Study Mode ─────────────────────────────────────────────────────
  const toggleYtStudy = (enable: boolean) => {
    setYtStudyMode(enable);
    if (enable) {
      setBlocked(b => b.filter(d => !YT_STUDY_DOMAINS.includes(d)));
      setAllowed(a => [...new Set([...a, ...YT_STUDY_DOMAINS])]);
    } else {
      setAllowed(a => a.filter(d => !YT_STUDY_DOMAINS.includes(d)));
    }
  };

  // ── Session ───────────────────────────────────────────────────────────────
  const startSession = async () => {
    if (blocked.length === 0) { Alert.alert('Nothing to block', 'Add sites to block first.'); return; }

    const finalBlocked = blocked.filter(d => !vitalSites.includes(d));

    if (VpnModule) {
      const hasPermission = await VpnModule.checkVpnPermission();
      if (!hasPermission) {
        Alert.alert('VPN Permission Required', 'DeepWork needs VPN permission to block distractions system-wide.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Grant', onPress: async () => {
              try {
                await VpnModule.startVpn(finalBlocked);
                startSessionInternal(finalBlocked, durRef.current, currentGoal);
              } catch (_) {}
            },
          },
        ]);
        return;
      }
      try { await VpnModule.startVpn(finalBlocked); } catch (e) { console.log('VPN error:', e); }
    }

    startSessionInternal(finalBlocked, durRef.current, currentGoal);
  };

  const startSessionInternal = (domains: string[], secs: number, g: string) => {
    setSessionActive(true); sessionRef.current = true;
    setRemaining(secs);
    setOnBreak(false); onBreakRef.current = false;
    setBlockLog([]);

    // Store refs for cross-closure access
    durRef.current = secs;
    sessionDomainsRef.current = domains;
    sessionGoalRef.current = g;

    // Wall-clock start time — accurate even when app is backgrounded
    sessionStartMsRef.current = Date.now();
    lastBreakEndMsRef.current = Date.now();

    if (VpnModule) {
      VpnModule.saveSessionState(domains, secs, g).catch(() => {});
      VpnModule.updateTimer(secs).catch(() => {});
    }

    tickerRef.current = setInterval(() => {
      if (onBreakRef.current) return;

      const elapsed = Math.floor((Date.now() - sessionStartMsRef.current) / 1000);
      const newRemaining = Math.max(0, secs - elapsed);
      setRemaining(newRemaining);

      // Update notification every 60s
      if (elapsed % 60 === 0 && VpnModule) {
        VpnModule.updateTimer(newRemaining).catch(() => {});
      }
      // Persist every 30s for boot recovery
      if (elapsed % 30 === 0 && VpnModule) {
        VpnModule.saveSessionState(domains, newRemaining, g).catch(() => {});
      }

      // Break trigger: X minutes after last break ended (or session start)
      const brkIntervalMs = brkIntervalRef.current * 60 * 1000;
      if (brkIntervalRef.current > 0 && brkIntervalMs > 0) {
        const timeSinceLastBreak = Date.now() - lastBreakEndMsRef.current;
        const secsUntilBrk = Math.max(0, Math.ceil((brkIntervalMs - timeSinceLastBreak) / 1000));
        setSecsUntilBreak(secsUntilBrk);
        if (secsUntilBrk <= 0 && newRemaining > 0) {
          triggerBreak();
          return;
        }
      }

      if (newRemaining <= 0) completeSession();
    }, 1000);
  };

  const triggerBreak = () => {
    setOnBreak(true); onBreakRef.current = true;
    breakStartMsRef.current = Date.now();
    const brkSecs = brkDurRef.current * 60;
    setBreakRemaining(brkSecs);
    setShowBreakModal(true);

    breakTickerRef.current = setInterval(() => {
      const breakElapsed = Math.floor((Date.now() - breakStartMsRef.current) / 1000);
      const newBreakRem = Math.max(0, brkDurRef.current * 60 - breakElapsed);
      setBreakRemaining(newBreakRem);
      if (newBreakRem <= 0) endBreak();
    }, 1000);
  };

  const endBreak = () => {
    clearInterval(breakTickerRef.current);
    lastBreakEndMsRef.current = Date.now();
    // Advance sessionStartMs to exclude break time (keeps wall-clock accurate)
    sessionStartMsRef.current += brkDurRef.current * 60 * 1000;
    setOnBreak(false); onBreakRef.current = false;
    setShowBreakModal(false);
  };

  const completeSession = async () => {
    clearInterval(tickerRef.current);
    setSessionActive(false); sessionRef.current = false;

    const domains = sessionDomainsRef.current;
    const g = sessionGoalRef.current;
    const mins = Math.round(durRef.current / 60);

    if (VpnModule) {
      await VpnModule.stopVpn().catch(() => {});
      await VpnModule.clearSessionState().catch(() => {});
    }

    const newSess = statSess + 1;
    const newMin = statMin + mins;
    setStatSess(newSess);
    setStatMin(newMin);
    await AsyncStorage.setItem('dw_sess', String(newSess));
    await AsyncStorage.setItem('dw_min', String(newMin));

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

    Alert.alert('Session Complete!', `${mins} minutes of deep work. Outstanding.`, [
      { text: 'Done' },
      {
        text: 'Go again', onPress: () => {
          setAiResult(null); setGoal(''); setBlocked([]); setAllowed([]);
          setManualMode(false); setYtStudyMode(false);
        },
      },
    ]);
    sessionStartMsRef.current = 0;
    setAiResult(null); setGoal(''); setBlocked([]); setAllowed([]);
    setManualMode(false); setYtStudyMode(false);
  };

  // ── Log & stats ───────────────────────────────────────────────────────────
  const addToLog = (domain: string) => {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setBlockLog(l => [{ domain, time, id: Date.now() }, ...l].slice(0, 30));
    setStatBlkCount(n => { const v = n + 1; AsyncStorage.setItem('dw_blk', String(v)); return v; });
  };

  const loadStats = async () => {
    const [s, m, b] = await Promise.all([
      AsyncStorage.getItem('dw_sess'), AsyncStorage.getItem('dw_min'), AsyncStorage.getItem('dw_blk'),
    ]);
    setStatSess(+s! || 0); setStatMin(+m! || 0); setStatBlkCount(+b! || 0);
  };

  const loadHistory = async () => {
    const raw = await AsyncStorage.getItem('dw_history');
    if (raw) setSessionHistory(JSON.parse(raw));
  };

  const saveVitalSites = async (sites: string[]) => {
    setVitalSites(sites);
    await AsyncStorage.setItem('dw_vital', JSON.stringify(sites));
  };

  const normalizeDomain = (raw: string) =>
    raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');

  // ── Derived ───────────────────────────────────────────────────────────────
  const ringColor = onBreak ? C.blue : (remaining <= 0 ? C.green : C.amber);
  const ringState = !sessionActive ? 'waiting' : onBreak ? 'break' : remaining <= 0 ? 'done' : 'focusing';

  const durOptions = [
    { label: '25m', val: 25 }, { label: '45m', val: 45 },
    { label: '1h', val: 60 }, { label: '90m', val: 90 }, { label: '2h', val: 120 },
  ];
  const brkIntervalOptions = [
    { label: '20m', val: 20 }, { label: '25m', val: 25 },
    { label: '30m', val: 30 }, { label: '45m', val: 45 }, { label: 'None', val: 0 },
  ];
  const brkDurOptions = [
    { label: '3m', val: 3 }, { label: '5m', val: 5 },
    { label: '10m', val: 10 }, { label: '15m', val: 15 },
  ];

  // ── Render ────────────────────────────────────────────────────────────────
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

      {/* ── FOCUS TAB ─────────────────────────────────────────────────────── */}
      {(activeTab === 'focus' || sessionActive) && (
        <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent} showsVerticalScrollIndicator={false}>

          <View style={s.ringWrap}>
            <Ring remaining={remaining} total={durSecs} color={ringColor} state={ringState} />
          </View>

          {/* Active session goal + next break */}
          {sessionActive && currentGoal ? (
            <View style={s.card}>
              <Text style={s.cardLabel}>CURRENT GOAL</Text>
              <Text style={[s.bodyTxt, { color: C.hi }]}>{currentGoal}</Text>
              {brkInterval > 0 && secsUntilBreak > 0 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
                  <Text style={[s.mono, { color: C.dim, fontSize: 11 }]}>NEXT BREAK</Text>
                  <Text style={[s.mono, { color: C.blue }]}>
                    {Math.floor(secsUntilBreak / 60).toString().padStart(2, '0')}:{(secsUntilBreak % 60).toString().padStart(2, '0')}
                  </Text>
                </View>
              )}
            </View>
          ) : null}

          {/* Block log during session */}
          {sessionActive && blockLog.length > 0 && (
            <View style={s.card}>
              <Text style={s.cardLabel}>BLOCK LOG</Text>
              {blockLog.slice(0, 6).map(item => (
                <View key={item.id} style={s.logItem}>
                  <Text style={[s.mono, { color: C.red, flex: 1 }]}>{item.domain}</Text>
                  <Text style={[s.mono, { color: C.dim, fontSize: 11 }]}>{item.time}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Goal input */}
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

          {/* Block list editor */}
          {aiResult && !sessionActive && (
            <View style={s.card}>
              <Text style={s.aiTitle}>{aiResult.goalSummary}</Text>
              {!!aiResult.rationale && !manualMode && (
                <Text style={[s.bodyTxt, { borderLeftWidth: 2, borderLeftColor: C.amber, paddingLeft: 12 }]}>
                  {aiResult.rationale}
                </Text>
              )}

              {/* YouTube Study Mode toggle */}
              <TouchableOpacity
                style={[s.toggleRow, ytStudyMode && { borderColor: C.blue, backgroundColor: C.blueLo }]}
                onPress={() => toggleYtStudy(!ytStudyMode)}>
                <Text style={[s.toggleLabel, { color: ytStudyMode ? C.blue : C.dim }]}>
                  ▶  YouTube Study Mode {ytStudyMode ? 'ON' : 'OFF'}
                </Text>
                <Text style={[s.mono, { fontSize: 10, color: ytStudyMode ? C.blue : C.muted, marginTop: 2 }]}>
                  {ytStudyMode ? 'YouTube allowed for study purposes' : 'Blocks YouTube entirely'}
                </Text>
              </TouchableOpacity>

              {/* Quick preset buttons */}
              <Text style={[s.cardLabel, { marginTop: 4 }]}>QUICK ADD</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', gap: 7 }}>
                  {Object.keys(PRESETS).map(name => (
                    <TouchableOpacity key={name} style={s.presetBtn} onPress={() => applyPreset(name)}>
                      <Text style={s.presetTxt}>+ {name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              {/* Blocked list */}
              <Text style={s.cardLabel}>BLOCKED — tap to remove</Text>
              <View style={s.chipRow}>
                {blocked.length === 0
                  ? <Text style={[s.mono, { color: C.muted, fontSize: 11 }]}>None — add below or use Quick Add</Text>
                  : blocked.map(d => <Chip key={d} label={d} type="blocked" onRemove={() => setBlocked(b => b.filter(x => x !== d))} />)}
              </View>
              <View style={s.addRow}>
                <TextInput style={s.addInput} placeholder="Add site to block…" placeholderTextColor={C.muted}
                  value={extraBlock} onChangeText={setExtraBlock} autoCapitalize="none" />
                <TouchableOpacity style={s.addBtnRed} onPress={() => {
                  const v = normalizeDomain(extraBlock);
                  if (v && v.includes('.')) { setBlocked(b => [...new Set([...b, v])]); setExtraBlock(''); }
                }}><Text style={{ color: C.red, fontWeight: '600' }}>+ Block</Text></TouchableOpacity>
              </View>

              {/* Allowed list */}
              <Text style={[s.cardLabel, { marginTop: 10 }]}>ALLOWED — helps your goal</Text>
              <View style={s.chipRow}>
                {allowed.length === 0
                  ? <Text style={[s.mono, { color: C.muted, fontSize: 11 }]}>None</Text>
                  : allowed.map(d => <Chip key={d} label={d} type="allowed" onRemove={() => setAllowed(a => a.filter(x => x !== d))} />)}
              </View>
              <View style={s.addRow}>
                <TextInput style={s.addInput} placeholder="Allow a site…" placeholderTextColor={C.muted}
                  value={extraAllow} onChangeText={setExtraAllow} autoCapitalize="none" />
                <TouchableOpacity style={s.addBtnGreen} onPress={() => {
                  const v = normalizeDomain(extraAllow);
                  if (v && v.includes('.')) { setAllowed(a => [...new Set([...a, v])]); setExtraAllow(''); }
                }}><Text style={{ color: C.green, fontWeight: '600' }}>+ Allow</Text></TouchableOpacity>
              </View>
            </View>
          )}

          {/* Session configuration */}
          {aiResult && !sessionActive && (
            <View style={s.card}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[s.bodyTxt, { color: C.hi, fontWeight: '600' }]}>Configure session</Text>
                <Text style={s.mono}>{blocked.length} blocked · {vitalSites.length} vital</Text>
              </View>

              <Text style={[s.cardLabel, { marginTop: 12 }]}>SESSION LENGTH</Text>
              <View style={s.chipRow}>
                {durOptions.map(o => (
                  <TouchableOpacity key={o.val} style={[s.durChip, selectedDur === o.val && s.durChipSel]}
                    onPress={() => { setSelectedDur(o.val); setDurSecs(o.val * 60); setRemaining(o.val * 60); durRef.current = o.val * 60; }}>
                    <Text style={[s.durChipTxt, { color: selectedDur === o.val ? C.amber : C.dim }]}>{o.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={[s.cardLabel, { marginTop: 12 }]}>BREAK EVERY</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={s.chipRow}>
                  {brkIntervalOptions.map(o => (
                    <TouchableOpacity key={o.val} style={[s.durChip, brkInterval === o.val && s.durChipSel]}
                      onPress={() => { setBrkInterval(o.val); brkIntervalRef.current = o.val; }}>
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
                        onPress={() => { setBrkDur(o.val); brkDurRef.current = o.val; }}>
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
                Once started, the session cannot be ended early.
              </Text>
            </View>
          )}

          {/* Lifetime stats */}
          {!sessionActive && (
            <View style={s.statsRow}>
              {([['Sessions', statSess], ['Min focused', statMin], ['Blocked', statBlkCount]] as [string, number][]).map(([lbl, val]) => (
                <View key={lbl} style={s.statCard}>
                  <Text style={s.statVal}>{val}</Text>
                  <Text style={s.statLbl}>{lbl}</Text>
                </View>
              ))}
            </View>
          )}
        </ScrollView>
      )}

      {/* ── HISTORY TAB ───────────────────────────────────────────────────── */}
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
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.bodyTxt, { color: C.hi, fontWeight: '600' }]} numberOfLines={2}>{h.goal}</Text>
                    <Text style={[s.mono, { color: C.dim, fontSize: 11, marginTop: 4 }]}>{h.date} · {h.time}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Text style={[s.mono, { color: C.amber, fontSize: 14 }]}>{h.minutes}m</Text>
                    <Text style={[s.mono, { color: C.red, fontSize: 11 }]}>{h.blockedCount} blocked</Text>
                  </View>
                </View>
              </View>
            ))
          )}
        </ScrollView>
      )}

      {/* ── SETTINGS TAB ──────────────────────────────────────────────────── */}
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
              Always allowed, even during a session. Tap to remove.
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
              <TouchableOpacity
                style={[s.addBtnGreen, { borderColor: C.blue, backgroundColor: C.blueLo }]}
                onPress={() => {
                  const v = normalizeDomain(vitalInput);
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
            <TouchableOpacity style={s.settingRow}
              onPress={() => VpnModule?.requestDeviceAdmin().catch(() => {})}>
              <View style={{ flex: 1 }}>
                <Text style={[s.bodyTxt, { color: C.hi }]}>Uninstall Protection</Text>
                <Text style={[s.mono, { color: C.dim, fontSize: 11 }]}>Device Admin — prevents uninstall during sessions</Text>
              </View>
              <Text style={[s.mono, { color: C.amber }]}>Enable →</Text>
            </TouchableOpacity>
          </View>

          <Text style={[s.sectionLabel, { marginTop: 16 }]}>STATS</Text>
          <View style={s.statsRow}>
            {([['Sessions', statSess], ['Min focused', statMin], ['Blocked', statBlkCount]] as [string, number][]).map(([lbl, val]) => (
              <View key={lbl} style={s.statCard}>
                <Text style={s.statVal}>{val}</Text>
                <Text style={s.statLbl}>{lbl}</Text>
              </View>
            ))}
          </View>
          <TouchableOpacity style={[s.card, { alignItems: 'center', marginTop: 0 }]}
            onPress={() => Alert.alert('Reset stats?', 'This clears all session stats and history.', [
              { text: 'Cancel' },
              {
                text: 'Reset', style: 'destructive', onPress: async () => {
                  await AsyncStorage.multiRemove(['dw_sess', 'dw_min', 'dw_blk', 'dw_history']);
                  setStatSess(0); setStatMin(0); setStatBlkCount(0); setSessionHistory([]);
                },
              },
            ])}>
            <Text style={[s.mono, { color: C.red, fontSize: 12 }]}>Reset all stats &amp; history</Text>
          </TouchableOpacity>

        </ScrollView>
      )}

      {/* ── API Key Modal ──────────────────────────────────────────────────── */}
      <Modal visible={showApiKeyModal} transparent animationType="fade">
        <View style={s.modalBg}>
          <View style={[s.modalCard, { gap: 14 }]}>
            <Text style={s.modalTitle}>API Key</Text>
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
              console.anthropic.com · stays on this device
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, width: '100%' }}>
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
                <Text style={s.btnTxt}>Save</Text>
              </TouchableOpacity>
            </View>
            {apiKey ? (
              <TouchableOpacity onPress={async () => {
                await AsyncStorage.removeItem('dw_api_key');
                setApiKey(''); setApiKeyInput(''); setShowApiKeyModal(false);
              }}>
                <Text style={[s.mono, { color: C.red, fontSize: 11, textAlign: 'center' }]}>Remove key</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* ── Block notification ────────────────────────────────────────────── */}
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
            <Text style={[s.mono, { color: C.dim, fontSize: 11, marginTop: 4 }]}>Closes automatically</Text>
          </View>
        </View>
      </Modal>

      {/* ── Break Modal ───────────────────────────────────────────────────── */}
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
  tabTxt: { fontFamily: MONO, fontSize: 11, letterSpacing: 1 },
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
  chipTxt: { fontSize: 12, fontFamily: MONO },
  addRow: { flexDirection: 'row', gap: 8, marginTop: 6 },
  addInput: { flex: 1, backgroundColor: C.bg, borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7, color: C.hi, fontFamily: MONO, fontSize: 12 },
  addBtnRed: { backgroundColor: C.redLo, borderWidth: 1, borderColor: C.red, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, justifyContent: 'center' },
  addBtnGreen: { backgroundColor: C.greenLo, borderWidth: 1, borderColor: C.green, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, justifyContent: 'center' },
  presetBtn: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  presetTxt: { fontFamily: MONO, fontSize: 12, color: C.text },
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
  toggleRow: { borderWidth: 1, borderColor: C.border, borderRadius: 10, padding: 12 },
  toggleLabel: { fontWeight: '600', fontSize: 13 },
  settingRow: { flexDirection: 'row', alignItems: 'center' },
});
