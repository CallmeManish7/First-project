// Sehat Saathi – voice-first medicine reminder and emergency alert (prototype).
// The browser speech engine stands in for a real phone call (IVR) + Indian-language speech provider.
// No API key is needed. If the mic is unavailable, tapping buttons or typing works instead.

const $ = (id) => document.getElementById(id);
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CONTACTS = ['Rajesh (son, Pune)', 'Pooja (daughter, Mumbai)', 'Sunita Devi (neighbour)'];
const VILLAGE = 'Siwan, Bihar';

// Every spoken line: [Hindi for speech, English for the subtitle].
const L = {
  remind: ['पापा, शुगर की गोली खा लीजिए।', 'Papa, please take your sugar tablet.'],
  good: ['बहुत अच्छा पापा।', 'Very good, Papa.'],
  later: ['कोई बात नहीं पापा, अभी खा लीजिए। मैं थोड़ी देर बाद फिर फोन करूँगा।', 'No problem. Please take it now. I will call again soon.'],
  how: ['आज तबीयत कैसी है?', 'How are you feeling today?'],
  what: ['क्या हुआ? चक्कर, दर्द, या साँस की दिक्कत?', 'What happened? Dizziness, pain, or trouble breathing?'],
  fine: ['बहुत अच्छा। अपना ध्यान रखिए।', 'Good. Take care.'],
  rest: ['आराम कीजिए और पानी पीजिए। ठीक न लगे तो मुझे फिर बताइए।', 'Rest and drink water. Tell me again if it does not pass.'],
  tell: ['मैं अभी आपके बच्चों को बता रहा हूँ। आप बैठ जाइए या लेट जाइए।', 'I am telling your children now. Please sit or lie down.'],
  done: ['मैंने परिवार को बता दिया है। मदद आ रही है।', 'I have told your family. Help is coming.'],
  silence: ['मुझे आवाज़ नहीं आई। कृपया फिर बोलिए।', 'I did not hear you. Please speak again.'],
  noise: ['शोर हो रहा है, मुझे सुनाई नहीं दिया। फ़ोन के पास आकर बोलिए।', 'It is noisy and I could not hear. Please speak close to the phone.'],
  confirm: ['मैंने सुना: {t}। क्या यह सही है? हाँ या नहीं बताइए।', 'I heard: {t}. Is that right? Say yes or no.'],
  offtopic: ['मैं सिर्फ़ दवा और तबीयत के बारे में समझ सकता हूँ।', 'I can only help with medicine and health.'],
};

// Keyword lists in Devanagari, Roman Hindi, Bhojpuri and English, matched as partial words.
const K = {
  taken: ['kha li', 'khali', 'kha liya', 'ho gaya', 'le li', 'khaili', 'lihni', 'खा ली', 'खा लिया', 'हो गया', 'ले ली', 'खइली', 'taken', 'done'],
  not: ['nahi', 'nahin', 'naikhi', 'abhi na', 'नहीं', 'नही', 'अभी ना', 'not yet', "didn't"],
  well: ['theek hoon', 'thik hoon', 'accha', 'achha', 'badhiya', 'sab theek', 'ठीक हूँ', 'ठीक हूं', 'अच्छा', 'बढ़िया', 'fine', 'good'],
  unwell: ['theek nahi', 'thik nahi', 'tabiyat kharab', 'kharab ba', 'help', 'madad', 'bachao', 'तबीयत', 'मदद', 'बचाओ', 'not well', 'unwell'],
  serious: ['seene', 'chest', 'saans', 'sans', 'breath', 'behosh', 'gir gaya', 'fell', 'bol nahi', 'bahut chakkar', 'ulti', 'bachao', 'help',
    'सीने', 'सांस', 'साँस', 'बेहोश', 'गिर गया', 'बचाओ', 'बहुत चक्कर', 'उल्टी', 'faint'],
  mild: ['halka', 'thakan', 'kamzori', 'thoda', 'pet', 'cold', 'cough', 'sar dard', 'हल्का', 'थकान', 'कमजोरी', 'थोड़ा', 'पेट', 'सिर दर्द', 'chakkar', 'चक्कर', 'tired', 'headache', 'dizzy'],
  yes: ['haan', 'han', 'ji', 'yes', 'sahi', 'हाँ', 'हां', 'सही', 'जी'],
  no: ['nahi', 'no', 'नहीं', 'नही'],
};
const has = (t, list) => list.some((w) => t.toLowerCase().includes(w));

function doseIntent(t) {
  if (has(t, K.not)) return 'not';          // check "not" first: "nahi khayi" contains "kha"
  if (has(t, K.taken)) return 'taken';
  return null;
}

function severity(t) {
  if (has(t, K.serious)) return 'serious';
  if (has(t, K.mild) && !/dard|दर्द/.test(t.replace(/sar dard|सिर दर्द|pet|पेट/gi, ''))) return 'mild';
  if (/dard|दर्द|pain/i.test(t)) return 'serious';  // unspecified pain: be safe
  return 'unclear';
}

// ---------- UI helpers ----------
const state = { doses: [], timeline: [], acked: false, running: false };
let pending = null;   // resolver for the current listen()
let rec = null;

function setScreen(mode, text) {
  $('screen').className = 'screen ' + mode;
  if (text) $('state').textContent = text;
}

function log(text, cls = '') {
  const time = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  state.timeline.unshift({ time, text, cls });
  $('timeline').innerHTML = state.timeline.map((e) => `<li class="${e.cls}">${e.time} – ${e.text}</li>`).join('');
}

function logDose(status) {
  const cls = status === 'Taken' ? 'ok' : status === 'Not yet' ? 'warn' : 'bad';
  state.doses.push({ status, cls });
  $('doses').innerHTML = state.doses.map((d, i) =>
    `<li>8:00 AM sugar tablet, call ${i + 1}: <span class="${d.cls}">${d.status}</span></li>`).join('');
  log('Dose: ' + status, cls);
}

function understood(text) { $('understood').textContent = text ? 'What I understood: ' + text : ''; }

// ---------- Speaking ----------
function say(line, vars = {}) {
  let [hi, en] = line;
  Object.entries(vars).forEach(([k, v]) => { hi = hi.replace(`{${k}}`, v); en = en.replace(`{${k}}`, v); });
  $('said').textContent = hi;
  $('saidEn').textContent = en;
  setScreen('ring', 'Speaking…');
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return setTimeout(resolve, 1500);
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(hi);
    u.lang = 'hi-IN';
    u.rate = 0.85;                       // seniors need slower speech
    u.onend = resolve;
    u.onerror = resolve;
    setTimeout(resolve, 7000);           // never hang if no Hindi voice is installed
    window.speechSynthesis.speak(u);
  });
}

// ---------- Listening: speech, tap buttons and typed text all feed one place ----------
function listen(ms = 9000) {
  return new Promise((resolve) => {
    let finished = false;
    const timer = setTimeout(() => finish(null), ms);
    function finish(value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      pending = null;
      try { rec && rec.stop(); } catch (e) { /* already stopped */ }
      resolve(value);
    }
    pending = finish;
    setScreen('listening', 'Listening… speak now, or tap an answer');
    if (SR) {
      rec = new SR();
      rec.lang = 'hi-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        const r = e.results[0][0];
        finish({ text: r.transcript, conf: r.confidence || 0.8 });
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed') $('engine').textContent = 'Microphone blocked. Use the tap buttons or the text box.';
      };
      try { rec.start(); } catch (e) { /* mic busy */ }
    }
  });
}

function submit(text, conf = 0.9) {
  if (pending) pending(text === null ? null : { text, conf });
}

// Ask a question and handle silence, noise and low confidence before returning an answer.
async function ask(line, yesNoMode = false) {
  await say(line);
  for (let tries = 0; tries < 2; tries++) {
    const r = await listen();
    if (!r || !r.text.trim()) {
      $('heard').textContent = '(silence)';
      understood('');
      if (tries === 0) { await say(L.silence); continue; }
      return null;
    }
    $('heard').textContent = r.text;
    if (r.conf < 0.5 || r.text.trim().split(/\s+/).length < 1) {
      understood('Could not hear clearly (noise)');
      log('Background noise, asking again', 'warn');
      await say(L.noise);
      continue;
    }
    if (r.conf < 0.75 && !yesNoMode) {                // confirm before acting
      await say(L.confirm, { t: r.text });
      const a = await listen();
      if (a && has(a.text, K.yes) && !has(a.text, ['nahi', 'नहीं', 'no '])) return r;
      continue;
    }
    return r;
  }
  return null;
}

// ---------- Alerts ----------
function renderContacts(status) {
  $('contacts').innerHTML = CONTACTS.map((c, i) => {
    const s = status[i];
    const cls = s === 'Picked up' ? 'ok' : s === 'No answer' ? 'bad' : 'warn';
    return `<li>${c}: <span class="${cls}">${s}</span></li>`;
  }).join('');
}

function addSms(text) {
  const d = document.createElement('div');
  d.className = 'sms';
  d.textContent = 'SMS to all contacts: ' + text + ' (' + VILLAGE + ')';
  $('sms').appendChild(d);
}

async function alertFamily(message, targets = [0, 1, 2]) {
  state.acked = false;
  $('alert').hidden = false;
  $('alertText').textContent = message;
  setScreen('alarm', 'Alerting family');
  log('ALERT: ' + message, 'bad');
  const status = CONTACTS.map(() => 'Waiting');
  let pickedUp = false;
  for (let round = 1; round <= 3 && !pickedUp && !state.acked; round++) {
    targets.forEach((i) => { status[i] = 'Ringing…'; });
    renderContacts(status);
    await sleep(1800);
    targets.forEach((i) => {
      // For the demo, the first contact answers in round 2 unless "nobody answers" is ticked.
      const answers = !$('nobody').checked && round === 2 && i === targets[0];
      status[i] = answers ? 'Picked up' : 'No answer';
      if (answers) pickedUp = true;
    });
    renderContacts(status);
    if (round === 1) addSms(message);
    if (pickedUp) {
      log(CONTACTS[targets[0]] + ' picked up and heard the alert', 'ok');
      await say(['रामदीन जी को मदद चाहिए। ' + message, message]);
    } else if (round < 3) {
      log('No one answered, retrying (round ' + (round + 1) + ')', 'warn');
    }
  }
  if (!pickedUp) log('No one picked up after 3 rounds. SMS sent.', 'bad');
}

// ---------- The flow ----------
async function healthCheck() {
  const r = await ask(L.how);
  if (!r) return alertFamily('Ramdeen ji did not answer the health check. Please call him.');
  const t = r.text;
  understood('');
  if (has(t, K.well) && !has(t, K.unwell) && !has(t, K.serious)) {
    log('Health check: well', 'ok');
    return say(L.fine);
  }
  let sev = severity(t);
  let heard = t;
  if (sev === 'unclear') {                     // he said he is unwell but not how
    const r2 = await ask(L.what);
    heard = r2 ? r2.text : '';
    sev = r2 ? severity(r2.text) : 'serious';
    if (sev === 'unclear') sev = 'serious';    // safety rule: when unsure, escalate
  }
  understood(sev === 'serious' ? 'Serious: ' + heard : 'Mild: ' + heard);
  if (sev === 'mild') {
    log('Mild symptoms: ' + heard, 'warn');
    await say(L.rest);
    addSms('Ramdeen ji says he feels a little unwell: ' + heard + '. He is resting.');
    $('alert').hidden = false;
    $('alertText').textContent = 'Gentle update sent to family.';
    return;
  }
  await say(L.tell);
  await alertFamily('Ramdeen ji says he feels unwell: ' + heard);
  await say(L.done);
}

async function runCall() {
  if (state.running) return;
  state.running = true;
  $('start').disabled = true;
  setScreen('ring', 'Incoming call from Rajesh…');
  log('Reminder call started');
  try {
    for (let call = 1; call <= 2; call++) {
      const r = await ask(L.remind);
      const intent = r ? doseIntent(r.text) : null;
      if (intent === 'taken') {
        understood('Dose taken');
        logDose('Taken');
        await say(L.good);
        return await healthCheck();
      }
      if (!intent && r && !has(r.text, K.unwell)) await say(L.offtopic);
      if (r && has(r.text, K.unwell)) {         // he says "help" instead of answering
        logDose('Not yet');
        return await healthCheck();
      }
      understood(intent === 'not' ? 'Not taken yet' : 'No clear answer');
      logDose(intent === 'not' ? 'Not yet' : 'No clear answer');
      if (call === 1) {
        await say(L.later);
        setScreen('ring', '15 minutes later (shortened for the demo)…');
        log('Waiting 15 minutes before calling again');
        await sleep(2500);
      }
    }
    logDose('Missed');
    await alertFamily('Ramdeen ji has missed two doses in a row.', [0]);
  } finally {
    state.running = false;
    $('start').disabled = false;
    setScreen('idle', 'Call ended. Press the button to run it again.');
  }
}

function resetDemo() {
  window.speechSynthesis && window.speechSynthesis.cancel();
  if (pending) pending(null);
  Object.assign(state, { doses: [], timeline: [], acked: false });
  $('doses').innerHTML = '<li class="empty">No doses logged yet.</li>';
  $('timeline').innerHTML = '<li class="empty">Nothing yet.</li>';
  $('alert').hidden = true;
  $('sms').innerHTML = '';
  ['said', 'saidEn', 'heard', 'understood'].forEach((id) => { $(id).textContent = id === 'said' || id === 'heard' ? '–' : ''; });
  setScreen('idle', 'Press the button to simulate the 8:00 AM call.');
}

// ---------- Wire up the page ----------
$('engine').textContent = SR
  ? 'Voice engine: your browser (no key needed). Works best in Chrome.'
  : 'This browser has no speech recognition. Use the tap buttons or the text box.';
$('start').onclick = runCall;
$('reset').onclick = resetDemo;
$('ack').onclick = () => {
  state.acked = true;
  log('A family member pressed "Got it" and is calling him', 'ok');
  $('alertText').textContent = 'Acknowledged. A family member is on the way.';
};
document.querySelectorAll('[data-say]').forEach((b) => { b.onclick = () => submit(b.dataset.say); });
$('typed').onsubmit = (e) => { e.preventDefault(); submit($('typedText').value); $('typedText').value = ''; };
$('tSilence').onclick = () => submit(null);
$('tNoise').onclick = () => submit('khrr kshh', 0.3);
$('tLow').onclick = () => submit('seene mein dard', 0.6);
$('tMixed').onclick = () => submit('mera chest pain ho raha hai', 0.9);
