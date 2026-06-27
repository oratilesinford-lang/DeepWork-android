import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, StyleSheet,
  StatusBar, Modal, NativeEventEmitter, NativeModules, Alert,
  Platform, AppState, PermissionsAndroid,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Svg, { Circle } from 'react-native-svg';

const { VpnModule, CalendarModule } = NativeModules;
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

// Study-related keywords — if event title matches, YouTube Study Mode auto-enables
const STUDY_KEYWORDS = [
  'study', 'learn', 'lecture', 'class', 'homework', 'assignment',
  'revision', 'exam', 'course', 'tutorial', 'research', 'reading',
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
  ],
  'No News': [
    'cnn.com', 'bbc.com', 'foxnews.com', 'nytimes.com', 'theguardian.com',
    'washingtonpost.com', 'nbcnews.com', 'bloomberg.com', 'reuters.com',
  ],
  'No Gaming': [
    'store.steampowered.com', 'epicgames.com', 'twitch.tv',
    'roblox.com', 'minecraft.net', 'battlenet.com',
  ],
};

// ── Helpers ────────────────────────────────────────────────────────────────────
const normalizeDomain = (raw: string) =>
  raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');

const isStudyEvent = (title: string) =>
  STUDY_KEYWORDS.some(k => title.toLowerCase().includes(k));

const fmtTime = (ms: number) => {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const fmtDuration = (ms: number) => {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60 ? (m % 60) + 'm' : ''}`.trim();
};

const minsUntil = (ms: number) => Math.round((ms - Date.now()) / 60000);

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
  const map: any = {
    blocked: [C.redLo, C.red], allowed: [C.greenLo, C.green], vital: [C.blueLo, C.blue],
  };
  const [bg, border] = map[type] || map.blocked;
  return (
    <TouchableOpacity onPress={onRemove} style={[s.chip, { backgroundColor: bg, borderColor: border }]}>
      <Text style={[s.chipTxt, { color: border }]}>{type === 'vital' ? '★' : '●'} {label}</Text>
    </TouchableOpacity>
  );
}

function TabBar({ active, onChange }: any) {
  const tabs = ['Focus', 'Calendar', 'History', 'Settings'];
  return (
    <View style={s.tabBar}>
      {tabs.map(t => (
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

// ── CalendarEventCard ──────────────────────────────────────────────────────────
function EventCard({ ev, onStart, onSchedule, scheduled, analyzing }: any) {
  const mins = minsUntil(ev.startMs);
  const isPast = mins < 0;
  const isNow = mins <= 0 && Date.now() < ev.endMs;
  const study = isStudyEvent(ev.title);
  const dur = fmtDuration(ev.endMs - ev.startMs);

  return (
    <View style={[s.card, isNow && { borderColor: C.amber }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={[s.bodyTxt, { color: C.hi, fontWeight: '600' }]}>{ev.title}</Text>
          <Text style={[s.mono, { color: C.dim, fontSize: 11, marginTop: 3 }]}>
            {fmtTime(ev.startMs)} – {fmtTime(ev.endMs)} · {dur}
            {ev.calendar ? `  ·  ${ev.calendar}` : ''}
          </Text>
          {study && (
            <Text style={[s.mono, { color: C.blue, fontSize: 10, marginTop: 3 }]}>
              📚 Study session — YouTube Study Mode will be enabled
            </Text>
          )}
        </View>
        <View style={[s.pill, {
          borderColor: isNow ? C.amber : isPast ? C.muted : C.blue,
          backgroundColor: isNow ? C.amberLo : isPast ? 'transparent' : C.blueLo,
        }]}>
          <Text style={[s.pillTxt, { color: isNow ? C.amber : isPast ? C.muted : C.blue }]}>
            {isNow ? 'NOW' : isPast ? 'PAST' : `${mins}m`}
          </Text>
        </View>
      </View>

      {!isPast && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <TouchableOpacity style={[s.btn, { flex: 1, paddingVertical: 10 }]}
            onPress={() => onStart(ev)}>
            <Text style={[s.btnTxt, { fontSize: 13 }]}>Start now</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[s.btn, { flex: 1, paddingVertical: 10,
              backgroundColor: scheduled ? C.greenLo : C.surface,
              borderWidth: 1, borderColor: scheduled ? C.green : C.border }]}
            onPress={() => onSchedule(ev)}
            disabled={analyzing}>
            <Text style={[s.btnTxt, { fontSize: 13, color: scheduled ? C.green : C.dim }]}>
              {analyzing ? 'Preparing…' : scheduled ? '✓ Scheduled' : 'Auto-start'}
            </Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

// ── Main ───────────────────────────────────────────────────────────────────────
export default function App() {
  const [activeTab, setActiveTab] = useState<'focus' | 'calendar' | 'history' | 'settings'>('focus');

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

  // Calendar
  const [calPermission, setCalPermission] = useState(false);
  const [calEvents, setCalEvents] = useState<any[]>([]);
  const [calLoading, setCalLoading] = useState(false);
  const [scheduledEvents, setScheduledEvents] = useState<Record<string, boolean>>({});
  const [analyzingEvent, setAnalyzingEvent] = useState<string | null>(null);

  // History & stats
  const [sessionHistory, setSessionHistory] = useState<any[]>([]);
  const [statSess, setStatSess] = useState(0);
  const [statMin, setStatMin] = useState(0);
  const [statBlkCount, setStatBlkCount] = useState(0);

  // Timer refs — wall-clock based
  const tickerRef = useRef<any>(null);
  const breakTickerRef = useRef<any>(null);
  const sessionStartMsRef = useRef(0);
  const breakStartMsRef = useRef(0);
  const durRef = useRef(25 * 60);
  const brkDurRef = useRef(5);
  const brkIntervalRef = useRef(25);
  const lastBreakEndMsRef = useRef(0);
  const onBreakRef = useRef(false);
  const sessionRef = useRef(false);
  const sessionDomainsRef = useRef<string[]>([]);
  const sessionGoalRef = useRef('');

  // ── Boot ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      const k = await AsyncStorage.getItem('dw_api_key');
      if (k) setApiKey(k);

      const sv = await AsyncStorage.getItem('dw_vital');
      if (sv) setVitalSites(JSON.parse(sv));

      const sch = await AsyncStorage.getItem('dw_scheduled');
      if (sch) setScheduledEvents(JSON.parse(sch));

      await loadStats();
      await loadHistory();

      if (VpnModule) {
        const firstRun = await AsyncStorage.getItem('dw_admin_asked');
        if (!firstRun) {
          await AsyncStorage.setItem('dw_admin_asked', '1');
          setTimeout(() => VpnModule.requestDeviceAdmin().catch(() => {}), 1500);
        }
        // Resume persisted session
        try {
          const p = await VpnModule.getPersistedSession();
          if (p?.active && p.remainingSeconds > 60) {
            const domains = p.blockedDomains ? p.blockedDomains.split(',').filter(Boolean) : [];
            if (domains.length > 0) {
              setBlocked(domains);
              setCurrentGoal(p.goal || '');
              setAiResult({ goalSummary: p.goal || 'Resumed', rationale: '', block: domains, allow: [] });
              setDurSecs(p.remainingSeconds);
              setRemaining(p.remainingSeconds);
              durRef.current = p.remainingSeconds;
              startSessionInternal(domains, p.remainingSeconds, p.goal || '');
            }
          }
        } catch (_) {}
      }

      // Check calendar permission
      if (CalendarModule) {
        const has = await CalendarModule.hasPermission().catch(() => false);
        setCalPermission(has);
        if (has) loadCalendarEvents();
      }
    })();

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

  // AppState — sync timer on resume
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        if (sessionRef.current && sessionStartMsRef.current > 0) {
          if (onBreakRef.current) {
            const breakElapsed = Math.floor((Date.now() - breakStartMsRef.current) / 1000);
            const newBreakRem = Math.max(0, brkDurRef.current * 60 - breakElapsed);
            setBreakRemaining(newBreakRem);
            if (newBreakRem <= 0) endBreak();
          } else {
            const elapsed = Math.floor((Date.now() - sessionStartMsRef.current) / 1000);
            const newRem = Math.max(0, durRef.current - elapsed);
            setRemaining(newRem);
            if (newRem <= 0) completeSession();
          }
        }
        // Refresh calendar events when coming back to app
        if (calPermission && CalendarModule) loadCalendarEvents();
      }
    });
    return () => sub.remove();
  }, [calPermission]);

  useEffect(() => { onBreakRef.current = onBreak; }, [onBreak]);

  // ── Calendar ──────────────────────────────────────────────────────────────
  const requestCalendarPermission = async () => {
    try {
      const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.READ_CALENDAR,
        {
          title: 'Calendar Access',
          message: 'DeepWork needs your calendar to auto-start focus sessions at the right time.',
          buttonPositive: 'Allow',
          buttonNegative: 'Not now',
        },
      );
      const granted = result === PermissionsAndroid.RESULTS.GRANTED;
      setCalPermission(granted);
      if (granted) loadCalendarEvents();
    } catch (_) {}
  };

  const loadCalendarEvents = async () => {
    if (!CalendarModule) return;
    setCalLoading(true);
    try {
      const events = await CalendarModule.getUpcomingEvents(24); // next 24 hours
      setCalEvents(events || []);
    } catch (_) {}
    setCalLoading(false);
  };

  // Build a block list from an event, using AI if key available, else smart preset.
  const buildBlockListForEvent = async (ev: any): Promise<string[]> => {
    const study = isStudyEvent(ev.title);
    let domains: string[] = [
      ...PRESETS['No Social'],
      ...PRESETS['No Entertainment'],
      ...PRESETS['No News'],
      ...PRESETS['No Gaming'],
    ];
    // Remove YouTube if this is a study session
    if (study) domains = domains.filter(d => !YT_STUDY_DOMAINS.includes(d));

    if (!apiKey) return [...new Set(domains)];

    try {
      const system = `You are a focus assistant. Given a calendar event title, return domains to BLOCK during the session.
Be specific to the event — keep tools the person actually needs.
Return ONLY JSON: {"block":["domain.com",...],"allow":["domain.com",...]}
No protocol, no www, no markdown. 10-25 block domains, 3-8 allow domains.`;

      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-allow-browser': 'true',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-4-6', max_tokens: 600, system,
          messages: [{ role: 'user', content: `Calendar event: "${ev.title}"` }],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const raw = data.content.map((b: any) => b.text || '').join('').replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(raw);
        return parsed.block || domains;
      }
    } catch (_) {}

    return [...new Set(domains)];
  };

  // "Start now" — immediately launch session for a calendar event
  const startEventSession = async (ev: any) => {
    const durationSecs = Math.round((ev.endMs - ev.startMs) / 1000);
    const study = isStudyEvent(ev.title);

    setAnalyzingEvent(ev.id);
    const domains = await buildBlockListForEvent(ev);
    setAnalyzingEvent(null);

    const finalBlocked = domains.filter(d => !vitalSites.includes(d));
    const ytEnabled = study;

    setCurrentGoal(ev.title);
    setBlocked(finalBlocked);
    setAllowed(ytEnabled ? YT_STUDY_DOMAINS : []);
    setYtStudyMode(ytEnabled);
    setAiResult({ goalSummary: ev.title, rationale: study ? 'Study session — YouTube allowed.' : '', block: finalBlocked, allow: [] });
    setDurSecs(durationSecs);
    setRemaining(durationSecs);
    durRef.current = durationSecs;
    setSelectedDur(Math.round(durationSecs / 60));

    if (VpnModule) {
      const hasPermission = await VpnModule.checkVpnPermission().catch(() => false);
      if (!hasPermission) {
        Alert.alert('VPN Permission Required', 'DeepWork needs VPN permission to block distractions.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Grant', onPress: async () => {
            try { await VpnModule.startVpn(finalBlocked); } catch (_) {}
            startSessionInternal(finalBlocked, durationSecs, ev.title);
          }},
        ]);
        setActiveTab('focus');
        return;
      }
      try { await VpnModule.startVpn(finalBlocked); } catch (_) {}
    }

    setActiveTab('focus');
    startSessionInternal(finalBlocked, durationSecs, ev.title);
  };

  // "Auto-start" — pre-analyze and schedule alarm for event start time
  const scheduleEventAutoStart = async (ev: any) => {
    if (!CalendarModule) return;

    setAnalyzingEvent(ev.id);
    const domains = await buildBlockListForEvent(ev);
    setAnalyzingEvent(null);

    const finalBlocked = domains.filter(d => !vitalSites.includes(d));
    const domainsStr = finalBlocked.join(',');

    try {
      await CalendarModule.scheduleSessionAlarm(
        ev.id, ev.title, ev.startMs, ev.endMs, domainsStr,
      );
      const updated = { ...scheduledEvents, [ev.id]: true };
      setScheduledEvents(updated);
      await AsyncStorage.setItem('dw_scheduled', JSON.stringify(updated));
      Alert.alert(
        'Auto-start scheduled',
        `DeepWork will automatically start blocking at ${fmtTime(ev.startMs)} for "${ev.title}".`,
      );
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not schedule alarm.');
    }
  };

  // ── Analyze (manual / AI) ─────────────────────────────────────────────────
  const analyzeGoal = async () => {
    if (!goal.trim()) { Alert.alert('Add a goal', 'Describe what you want to achieve.'); return; }
    if (!apiKey) { setApiKeyInput(''); setShowApiKeyModal(true); return; }
    setAnalyzing(true);
    setCurrentGoal(goal.trim());

    const system = `You are a ruthless focus assistant. Given a goal, decide:
1. BLOCK: every distracting site — social, entertainment, news, gaming, messaging. 15-30 domains.
2. ALLOW: only sites that directly help this goal. 3-10 domains.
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
      setAiResult(parsed); setBlocked(parsed.block || []); setAllowed(parsed.allow || []);
      setManualMode(false);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not analyze goal.');
    }
    setAnalyzing(false);
  };

  const enableManualMode = () => {
    if (!goal.trim()) { Alert.alert('Add a goal', 'Type your goal first.'); return; }
    setCurrentGoal(goal.trim());
    setAiResult({ goalSummary: goal.trim(), rationale: '', block: [], allow: [] });
    setBlocked([]); setAllowed([]); setManualMode(true);
  };

  const applyPreset = (name: string) => setBlocked(b => [...new Set([...b, ...(PRESETS[name] || [])])]);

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
      const hasPermission = await VpnModule.checkVpnPermission().catch(() => false);
      if (!hasPermission) {
        Alert.alert('VPN Permission Required', 'DeepWork needs VPN permission.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Grant', onPress: async () => {
            try { await VpnModule.startVpn(finalBlocked); } catch (_) {}
            startSessionInternal(finalBlocked, durRef.current, currentGoal);
          }},
        ]);
        return;
      }
      try { await VpnModule.startVpn(finalBlocked); } catch (e) { console.log('VPN error:', e); }
    }
    startSessionInternal(finalBlocked, durRef.current, currentGoal);
  };

  const startSessionInternal = (domains: string[], secs: number, g: string) => {
    setSessionActive(true); sessionRef.current = true;
    setRemaining(secs); setOnBreak(false); onBreakRef.current = false; setBlockLog([]);
    durRef.current = secs;
    sessionDomainsRef.current = domains;
    sessionGoalRef.current = g;
    sessionStartMsRef.current = Date.now();
    lastBreakEndMsRef.current = Date.now();

    if (VpnModule) {
      VpnModule.saveSessionState(domains, secs, g).catch(() => {});
      VpnModule.updateTimer(secs).catch(() => {});
    }

    tickerRef.current = setInterval(() => {
      if (onBreakRef.current) return;
      const elapsed = Math.floor((Date.now() - sessionStartMsRef.current) / 1000);
      const newRem = Math.max(0, secs - elapsed);
      setRemaining(newRem);

      if (elapsed % 60 === 0 && VpnModule) VpnModule.updateTimer(newRem).catch(() => {});
      if (elapsed % 30 === 0 && VpnModule) VpnModule.saveSessionState(domains, newRem, g).catch(() => {});

      const brkMs = brkIntervalRef.current * 60 * 1000;
      if (brkIntervalRef.current > 0 && brkMs > 0) {
        const sinceBreak = Date.now() - lastBreakEndMsRef.current;
        const sUntilBrk = Math.max(0, Math.ceil((brkMs - sinceBreak) / 1000));
        setSecsUntilBreak(sUntilBrk);
        if (sUntilBrk <= 0 && newRem > 0) { triggerBreak(); return; }
      }
      if (newRem <= 0) completeSession();
    }, 1000);
  };

  const triggerBreak = () => {
    setOnBreak(true); onBreakRef.current = true;
    breakStartMsRef.current = Date.now();
    setBreakRemaining(brkDurRef.current * 60);
    setShowBreakModal(true);
    breakTickerRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - breakStartMsRef.current) / 1000);
      const rem = Math.max(0, brkDurRef.current * 60 - elapsed);
      setBreakRemaining(rem);
      if (rem <= 0) endBreak();
    }, 1000);
  };

  const endBreak = () => {
    clearInterval(breakTickerRef.current);
    lastBreakEndMsRef.current = Date.now();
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

    const newSess = statSess + 1, newMin = statMin + mins;
    setStatSess(newSess); setStatMin(newMin);
    await AsyncStorage.setItem('dw_sess', String(newSess));
    await AsyncStorage.setItem('dw_min', String(newMin));

    const entry = { id: Date.now(), goal: g, minutes: mins, blockedCount: domains.length,
      date: new Date().toLocaleDateString(), time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) };
    const newHist = [entry, ...sessionHistory].slice(0, 50);
    setSessionHistory(newHist);
    await AsyncStorage.setItem('dw_history', JSON.stringify(newHist));

    Alert.alert('Session Complete!', `${mins} min of deep work. Well done.`, [
      { text: 'Done' },
      { text: 'Go again', onPress: resetFocus },
    ]);
    resetFocus();
  };

  const resetFocus = () => {
    sessionStartMsRef.current = 0;
    setAiResult(null); setGoal(''); setBlocked([]); setAllowed([]);
    setManualMode(false); setYtStudyMode(false);
  };

  // ── Stats ─────────────────────────────────────────────────────────────────
  const addToLog = (domain: string) => {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setBlockLog(l => [{ domain, time, id: Date.now() }, ...l].slice(0, 30));
    setStatBlkCount(n => { const v = n + 1; AsyncStorage.setItem('dw_blk', String(v)); return v; });
  };
  const loadStats = async () => {
    const [s, m, b] = await Promise.all([AsyncStorage.getItem('dw_sess'), AsyncStorage.getItem('dw_min'), AsyncStorage.getItem('dw_blk')]);
    setStatSess(+s! || 0); setStatMin(+m! || 0); setStatBlkCount(+b! || 0);
  };
  const loadHistory = async () => { const r = await AsyncStorage.getItem('dw_history'); if (r) setSessionHistory(JSON.parse(r)); };
  const saveVitalSites = async (sites: string[]) => { setVitalSites(sites); await AsyncStorage.setItem('dw_vital', JSON.stringify(sites)); };

  // ── Derived ───────────────────────────────────────────────────────────────
  const ringColor = onBreak ? C.blue : remaining <= 0 ? C.green : C.amber;
  const ringState = !sessionActive ? 'waiting' : onBreak ? 'break' : remaining <= 0 ? 'done' : 'focusing';
  const durOptions = [{ label: '25m', val: 25 }, { label: '45m', val: 45 }, { label: '1h', val: 60 }, { label: '90m', val: 90 }, { label: '2h', val: 120 }];
  const brkIntervalOpts = [{ label: '20m', val: 20 }, { label: '25m', val: 25 }, { label: '30m', val: 30 }, { label: '45m', val: 45 }, { label: 'None', val: 0 }];
  const brkDurOpts = [{ label: '3m', val: 3 }, { label: '5m', val: 5 }, { label: '10m', val: 10 }, { label: '15m', val: 15 }];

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

          {!sessionActive && (
            <>
              <Text style={s.sectionLabel}>WHAT'S YOUR GOAL?</Text>
              <TextInput style={s.textarea} multiline
                placeholder="e.g. Study for biology exam, finish React project…"
                placeholderTextColor={C.muted} value={goal} onChangeText={setGoal} />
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
            </>
          )}

          {aiResult && !sessionActive && (
            <View style={s.card}>
              <Text style={s.aiTitle}>{aiResult.goalSummary}</Text>
              {!!aiResult.rationale && <Text style={[s.bodyTxt, { borderLeftWidth: 2, borderLeftColor: C.amber, paddingLeft: 12 }]}>{aiResult.rationale}</Text>}

              <TouchableOpacity style={[s.toggleRow, ytStudyMode && { borderColor: C.blue, backgroundColor: C.blueLo }]}
                onPress={() => toggleYtStudy(!ytStudyMode)}>
                <Text style={[s.toggleLabel, { color: ytStudyMode ? C.blue : C.dim }]}>
                  ▶  YouTube Study Mode {ytStudyMode ? 'ON' : 'OFF'}
                </Text>
                <Text style={[s.mono, { fontSize: 10, color: ytStudyMode ? C.blue : C.muted, marginTop: 2 }]}>
                  {ytStudyMode ? 'YouTube allowed for studying' : 'YouTube blocked entirely'}
                </Text>
              </TouchableOpacity>

              <Text style={[s.cardLabel, { marginTop: 4 }]}>QUICK ADD</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', gap: 7 }}>
                  {Object.keys(PRESETS).map(n => (
                    <TouchableOpacity key={n} style={s.presetBtn} onPress={() => applyPreset(n)}>
                      <Text style={s.presetTxt}>+ {n}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              <Text style={s.cardLabel}>BLOCKED — tap to remove</Text>
              <View style={s.chipRow}>
                {blocked.length === 0
                  ? <Text style={[s.mono, { color: C.muted, fontSize: 11 }]}>None yet</Text>
                  : blocked.map(d => <Chip key={d} label={d} type="blocked" onRemove={() => setBlocked(b => b.filter(x => x !== d))} />)}
              </View>
              <View style={s.addRow}>
                <TextInput style={s.addInput} placeholder="Add site to block…" placeholderTextColor={C.muted}
                  value={extraBlock} onChangeText={setExtraBlock} autoCapitalize="none" />
                <TouchableOpacity style={s.addBtnRed} onPress={() => {
                  const v = normalizeDomain(extraBlock);
                  if (v?.includes('.')) { setBlocked(b => [...new Set([...b, v])]); setExtraBlock(''); }
                }}><Text style={{ color: C.red, fontWeight: '600' }}>+ Block</Text></TouchableOpacity>
              </View>

              <Text style={[s.cardLabel, { marginTop: 10 }]}>ALLOWED</Text>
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
                  if (v?.includes('.')) { setAllowed(a => [...new Set([...a, v])]); setExtraAllow(''); }
                }}><Text style={{ color: C.green, fontWeight: '600' }}>+ Allow</Text></TouchableOpacity>
              </View>
            </View>
          )}

          {aiResult && !sessionActive && (
            <View style={s.card}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[s.bodyTxt, { color: C.hi, fontWeight: '600' }]}>Configure session</Text>
                <Text style={s.mono}>{blocked.length} blocked</Text>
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
                  {brkIntervalOpts.map(o => (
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
                    {brkDurOpts.map(o => (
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

      {/* ── CALENDAR TAB ──────────────────────────────────────────────────── */}
      {activeTab === 'calendar' && !sessionActive && (
        <ScrollView style={s.scroll} contentContainerStyle={s.scrollContent}>
          {!calPermission ? (
            <View style={[s.card, { alignItems: 'center', paddingVertical: 32, gap: 16 }]}>
              <Text style={{ fontSize: 40 }}>📅</Text>
              <Text style={[s.aiTitle, { textAlign: 'center' }]}>Calendar Integration</Text>
              <Text style={[s.bodyTxt, { textAlign: 'center', maxWidth: 280 }]}>
                Grant calendar access and DeepWork will auto-start a focus session whenever one of your events begins.
              </Text>
              <TouchableOpacity style={s.btn} onPress={requestCalendarPermission}>
                <Text style={s.btnTxt}>Grant Calendar Access</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                <Text style={s.sectionLabel}>NEXT 24 HOURS</Text>
                <TouchableOpacity onPress={loadCalendarEvents}>
                  <Text style={[s.mono, { color: C.amber, fontSize: 11 }]}>Refresh</Text>
                </TouchableOpacity>
              </View>

              {calLoading ? (
                <Text style={[s.mono, { color: C.dim, textAlign: 'center', paddingVertical: 20 }]}>Loading events…</Text>
              ) : calEvents.length === 0 ? (
                <View style={[s.card, { alignItems: 'center', paddingVertical: 24 }]}>
                  <Text style={[s.mono, { color: C.dim }]}>No events in the next 24 hours.</Text>
                </View>
              ) : (
                calEvents.map(ev => (
                  <EventCard key={ev.id} ev={ev}
                    onStart={startEventSession}
                    onSchedule={scheduleEventAutoStart}
                    scheduled={!!scheduledEvents[ev.id]}
                    analyzing={analyzingEvent === ev.id} />
                ))
              )}

              <View style={[s.card, { marginTop: 8 }]}>
                <Text style={[s.bodyTxt, { color: C.hi, fontWeight: '600' }]}>How it works</Text>
                <Text style={[s.bodyTxt, { color: C.dim }]}>
                  <Text style={{ color: C.text }}>Start now</Text> — immediately starts a session with an AI-generated block list tailored to the event.{'\n\n'}
                  <Text style={{ color: C.text }}>Auto-start</Text> — pre-analyzes the event and schedules an exact alarm. At the event start time the VPN activates automatically, even if the app is closed.{'\n\n'}
                  <Text style={{ color: C.blue }}>📚 Study events</Text> — YouTube Study Mode turns on automatically so students can still access educational content.{'\n\n'}
                  <Text style={{ color: C.green }}>Phone calls</Text> — always available. VPN blocks internet domains only; cellular calls are unaffected.
                </Text>
              </View>
            </>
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
            </View>
          ) : sessionHistory.map(h => (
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
          ))}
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
            <Text style={[s.bodyTxt, { color: C.dim, marginBottom: 4 }]}>
              Always allowed during any session, including calendar auto-starts.
            </Text>
            <Text style={[s.mono, { color: C.blue, fontSize: 11, marginBottom: 8 }]}>
              Phone calls are always safe — VPN only blocks internet domains, not cellular.
            </Text>
            <View style={s.chipRow}>
              {vitalSites.map(d => <Chip key={d} label={d} type="vital" onRemove={() => saveVitalSites(vitalSites.filter(x => x !== d))} />)}
            </View>
            <View style={[s.addRow, { marginTop: 10 }]}>
              <TextInput style={s.addInput} placeholder="Add vital site…" placeholderTextColor={C.muted}
                value={vitalInput} onChangeText={setVitalInput} autoCapitalize="none" />
              <TouchableOpacity style={[s.addBtnGreen, { borderColor: C.blue, backgroundColor: C.blueLo }]}
                onPress={() => {
                  const v = normalizeDomain(vitalInput);
                  if (v?.includes('.') && !vitalSites.includes(v)) { saveVitalSites([...vitalSites, v]); setVitalInput(''); }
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
            onPress={() => Alert.alert('Reset stats?', 'Clears all stats and history.', [
              { text: 'Cancel' },
              { text: 'Reset', style: 'destructive', onPress: async () => {
                await AsyncStorage.multiRemove(['dw_sess', 'dw_min', 'dw_blk', 'dw_history']);
                setStatSess(0); setStatMin(0); setStatBlkCount(0); setSessionHistory([]);
              }},
            ])}>
            <Text style={[s.mono, { color: C.red, fontSize: 12 }]}>Reset all stats &amp; history</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {/* ── Modals ────────────────────────────────────────────────────────── */}
      <Modal visible={showApiKeyModal} transparent animationType="fade">
        <View style={s.modalBg}>
          <View style={[s.modalCard, { gap: 14 }]}>
            <Text style={s.modalTitle}>API Key</Text>
            <TextInput style={[s.textarea, { minHeight: 0 }]}
              placeholder="sk-ant-api03-…" placeholderTextColor={C.muted}
              value={apiKeyInput} onChangeText={setApiKeyInput}
              autoCapitalize="none" autoCorrect={false} secureTextEntry />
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
                setApiKey(k); setShowApiKeyModal(false);
              }}>
                <Text style={s.btnTxt}>Save</Text>
              </TouchableOpacity>
            </View>
            {apiKey ? (
              <TouchableOpacity onPress={async () => { await AsyncStorage.removeItem('dw_api_key'); setApiKey(''); setShowApiKeyModal(false); }}>
                <Text style={[s.mono, { color: C.red, fontSize: 11, textAlign: 'center' }]}>Remove key</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal visible={showBlockModal} transparent animationType="fade">
        <View style={s.modalBg}>
          <View style={s.modalCard}>
            <Text style={{ fontSize: 44 }}>🚫</Text>
            <Text style={s.modalTitle}>Blocked</Text>
            <View style={s.domainBadge}><Text style={[s.mono, { color: C.red }]}>{blockedDomain}</Text></View>
            <Text style={[s.bodyTxt, { textAlign: 'center', maxWidth: 280 }]}>You're supposed to be: "{currentGoal}"</Text>
            <Text style={[s.mono, { color: C.dim, fontSize: 11, marginTop: 4 }]}>Closes automatically</Text>
          </View>
        </View>
      </Modal>

      <Modal visible={showBreakModal} transparent animationType="fade">
        <View style={[s.modalBg, { backgroundColor: 'rgba(8,10,20,0.98)' }]}>
          <View style={[s.modalCard, { gap: 16 }]}>
            <Text style={{ fontSize: 40 }}>🌿</Text>
            <Text style={s.modalTitle}>Break time</Text>
            <Text style={[s.bodyTxt, { textAlign: 'center', maxWidth: 280 }]}>Step away. Stretch, breathe, hydrate.</Text>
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
  tabTxt: { fontFamily: MONO, fontSize: 10, letterSpacing: 0.8 },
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
