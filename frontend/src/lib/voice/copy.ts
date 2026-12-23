import type { VoiceLanguage } from "@/lib/types";

/**
 * Words on the voice report screen. Kept to a few short phrases because many people using it
 * cannot read; icons and colours carry the meaning.
 *
 * The Pashto and Balochi text was not checked by a native speaker yet.
 */
export interface VoiceCopy {
  name: string;
  dir: "rtl" | "ltr";
  pressToSpeak: string;
  whatToSay: string;
  listening: string;
  pressToFinish: string;
  review: string;
  whatIsIt: string;
  send: string;
  again: string;
  photo: string;
  phone: string;
  sending: string;
  received: string;
  understanding: string;
  sentTo: string;
  waitingDepartment: string;
  seen: string;
  waitingSeen: string;
  notReached: string;
  call: string;
  allowMic: string;
  tooQuiet: string;
  offline: string;
  failed: string;
  placeFound: string;
  placeMissing: string;
  number: string;
  pin: string;
  heard: string;
  unclear: string;
  newReport: string;
  addMore: string;
  sendPlace: string;
  cancelledEmpty: string;
  cancelledRepeat: string;
  types: { flood: string; fire: string; earthquake: string; road_accident: string; medical: string; missing_person: string };
}

export const VOICE_COPY: Record<VoiceLanguage, VoiceCopy> = {
  ur: {
    name: "اردو",
    dir: "rtl",
    pressToSpeak: "دبائیں اور بولیں",
    whatToSay: "کیا ہوا؟ کہاں ہوا؟ کتنے لوگ ہیں؟",
    listening: "ہم سن رہے ہیں",
    pressToFinish: "بات ختم ہو تو دبائیں",
    review: "سن لیں، پھر بھیجیں",
    whatIsIt: "کیا ہوا؟ تصویر دبائیں",
    send: "بھیجیں",
    again: "دوبارہ بولیں",
    photo: "تصویر",
    phone: "آپ کا فون نمبر",
    sending: "بھیج رہے ہیں",
    received: "آپ کی رپورٹ مل گئی",
    understanding: "آپ کی آواز سمجھی جا رہی ہے",
    sentTo: "{dept} کو بھیج دی گئی",
    waitingDepartment: "ادارے کو بھیجی جا رہی ہے",
    seen: "ادارے نے دیکھ لی",
    waitingSeen: "ادارے کے جواب کا انتظار ہے",
    notReached: "ابھی کسی ادارے نے نہیں دیکھی۔ مدد کے لیے 1122 پر کال کریں",
    call: "جان خطرے میں ہے؟ 1122 پر کال کریں",
    allowMic: "مائیک کی اجازت دیں، پھر دوبارہ دبائیں",
    tooQuiet: "آواز نہیں آئی۔ فون قریب رکھ کر دوبارہ بولیں",
    offline: "انٹرنیٹ نہیں ہے۔ یہ صفحہ کھلا رکھیں، رپورٹ خود چلی جائے گی",
    failed: "رپورٹ نہیں گئی۔ دوبارہ دبائیں یا 1122 پر کال کریں",
    placeFound: "آپ کی جگہ مل گئی",
    placeMissing: "جگہ نہیں ملی۔ گاؤں یا سڑک کا نام ضرور بولیں",
    number: "رپورٹ نمبر",
    pin: "پن",
    heard: "ہم نے یہ سنا",
    unclear: "مشین پوری بات نہیں سمجھی۔ ادارے کے لوگ آپ کی آواز خود سنیں گے",
    newReport: "نئی رپورٹ",
    addMore: "مدد جلدی پہنچے، اس لیے یہ بھی بھیجیں",
    sendPlace: "میری جگہ بھیجیں",
    cancelledEmpty: "ہم نے کوئی آواز نہیں سنی، اس لیے رپورٹ منسوخ ہو گئی۔ دوبارہ بولیں",
    cancelledRepeat: "آپ کی یہ رپورٹ پہلے ہی مل چکی ہے۔ دوبارہ بھیجنے کی ضرورت نہیں",
    types: { flood: "سیلاب", fire: "آگ", earthquake: "زلزلہ", road_accident: "حادثہ", medical: "بیمار / زخمی", missing_person: "گمشدہ" },
  },
  ps: {
    name: "پښتو",
    dir: "rtl",
    pressToSpeak: "کېکاږئ او خبرې وکړئ",
    whatToSay: "څه پېښ شول؟ چېرته؟ څومره خلک دي؟",
    listening: "موږ اورو",
    pressToFinish: "چې خبره خلاصه شي، کېکاږئ",
    review: "واورئ، بیا یې ولېږئ",
    whatIsIt: "څه پېښ شول؟ انځور کېکاږئ",
    send: "ولېږئ",
    again: "بیا ووایئ",
    photo: "انځور",
    phone: "ستاسو د تلیفون شمېره",
    sending: "لېږل کېږي",
    received: "ستاسو راپور ترلاسه شو",
    understanding: "ستاسو غږ اورېدل کېږي",
    sentTo: "{dept} ته ولېږل شو",
    waitingDepartment: "ادارې ته لېږل کېږي",
    seen: "ادارې ولید",
    waitingSeen: "د ادارې ځواب ته انتظار دی",
    notReached: "تر اوسه هېڅ ادارې نه دی لیدلی. د مرستې لپاره 1122 ته زنګ ووهئ",
    call: "ژوند په خطر کې دی؟ 1122 ته زنګ ووهئ",
    allowMic: "د مایک اجازه ورکړئ، بیا یې کېکاږئ",
    tooQuiet: "غږ رانغی. تلیفون نږدې ونیسئ او بیا ووایئ",
    offline: "انټرنېټ نشته. دا پاڼه خلاصه پرېږدئ، راپور به پخپله لاړ شي",
    failed: "راپور لاړ نه شو. بیا کېکاږئ یا 1122 ته زنګ ووهئ",
    placeFound: "ستاسو ځای وموندل شو",
    placeMissing: "ځای ونه موندل شو. د کلي یا سړک نوم خامخا ووایئ",
    number: "د راپور شمېره",
    pin: "پن",
    heard: "موږ دا واورېدل",
    unclear: "ماشین ټوله خبره ونه پوهېده. د ادارې خلک به ستاسو غږ پخپله واوري",
    newReport: "نوی راپور",
    addMore: "د ژر مرستې لپاره دا هم ولېږئ",
    sendPlace: "زما ځای ولېږئ",
    cancelledEmpty: "موږ هېڅ غږ وانه ورېد، راپور لغوه شو. بیا ووایئ",
    cancelledRepeat: "ستاسو دا راپور مخکې رسېدلی دی. بیا لېږلو ته اړتیا نشته",
    types: { flood: "سېلاب", fire: "اور", earthquake: "زلزله", road_accident: "حادثه", medical: "ناروغ / ټپي", missing_person: "ورک" },
  },
  bal: {
    name: "بلوچی",
    dir: "rtl",
    pressToSpeak: "پرنچ اِت ءُ ھبر بکن اِت",
    whatToSay: "چے بوتگ؟ کجا بوتگ؟ چنت مردم اَنت؟",
    listening: "ما گوش دارگا اِیں",
    pressToFinish: "ھبر ھلاس بوت، پرنچ اِت",
    review: "گوش بدار اِت، پدا دیم بدئے اِت",
    whatIsIt: "چے بوتگ؟ اکسا پرنچ اِت",
    send: "دیم بدئے اِت",
    again: "پدا بگوش اِت",
    photo: "اکس",
    phone: "شمئے فون نمبر",
    sending: "دیم دئیگ بوگا اِنت",
    received: "شمئے رپورٹ رَست",
    understanding: "شمئے توار گوش دارگ بوگا اِنت",
    sentTo: "{dept} ءَ دیم دئیگ بوت",
    waitingDepartment: "ادارہا دیم دئیگ بوگا اِنت",
    seen: "ادارہا دیست",
    waitingSeen: "ادارہ ئے پسّوئے ودار اِنت",
    notReached: "انگت ھچ ادارہا نہ دیستگ۔ کمک ءِ واستا 1122 ءَ فون بکن اِت",
    call: "زند ھترا اِنت؟ 1122 ءَ فون بکن اِت",
    allowMic: "مائیک ئے اجازتا بدئے اِت، پدا پرنچ اِت",
    tooQuiet: "توار نیاتک۔ فونا نزّیک بدار اِت ءُ پدا بگوش اِت",
    offline: "انٹرنیٹ نیست۔ اے تاکا پچ بدار اِت، رپورٹ وت رَوت",
    failed: "رپورٹ نہ شُت۔ پدا پرنچ اِت یا 1122 ءَ فون بکن اِت",
    placeFound: "شمئے جاگہ در گیجگ بوت",
    placeMissing: "جاگہ در نہ کپت۔ میتگ یا راہ ئے ناما بگوش اِت",
    number: "رپورٹ نمبر",
    pin: "پن",
    heard: "ما اے اِشکُت",
    unclear: "مشینا سرجمیں ھبر سرپد نہ بوت۔ ادارہ ئے مردم شمئے توارا وت گوش دارنت",
    newReport: "نوکیں رپورٹ",
    addMore: "زوت کمک ءِ واستا اے ھم دیم بدئے اِت",
    sendPlace: "منی جاگہا دیم بدئے اِت",
    cancelledEmpty: "ما ھچ توار نہ اِشکُت، رپورٹ کینسل بوت۔ پدا بگوش اِت",
    cancelledRepeat: "شمئے اے رپورٹ پیسرا رَستگ۔ پدا دیم دئیگ ئے زلورت نیست",
    types: { flood: "ھار", fire: "آس", earthquake: "زمین چنڈ", road_accident: "حادثہ", medical: "نادراہ / ٹپّی", missing_person: "گار" },
  },
  en: {
    name: "English",
    dir: "ltr",
    pressToSpeak: "Press and speak",
    whatToSay: "What happened? Where? How many people?",
    listening: "We are listening",
    pressToFinish: "Press when you finish",
    review: "Listen, then send",
    whatIsIt: "What happened? Tap a picture",
    send: "Send",
    again: "Speak again",
    photo: "Photo",
    phone: "Your phone number",
    sending: "Sending",
    received: "We got your report",
    understanding: "Understanding your voice",
    sentTo: "Sent to {dept}",
    waitingDepartment: "Sending to the department",
    seen: "The department has seen it",
    waitingSeen: "Waiting for the department to answer",
    notReached: "No department has seen this yet. Call 1122 for help",
    call: "Life in danger? Call 1122",
    allowMic: "Allow the microphone, then press again",
    tooQuiet: "We heard nothing. Hold the phone closer and speak again",
    offline: "No internet. Keep this page open and the report will send itself",
    failed: "The report was not sent. Press again or call 1122",
    placeFound: "Your place was found",
    placeMissing: "Place not found. Please say the village or road name",
    number: "Report number",
    pin: "PIN",
    heard: "We heard this",
    unclear: "The computer did not understand everything. People at the department will listen to your voice",
    newReport: "New report",
    addMore: "Send these too, so help comes faster",
    sendPlace: "Send my place",
    cancelledEmpty: "We heard no voice, so this report was cancelled. Please speak again",
    cancelledRepeat: "We already have this report. You do not need to send it again",
    types: { flood: "Flood", fire: "Fire", earthquake: "Earthquake", road_accident: "Accident", medical: "Sick / injured", missing_person: "Missing" },
  },
};

export const VOICE_LANGUAGE_ORDER: VoiceLanguage[] = ["ur", "ps", "bal", "en"];
/** Letters Urdu does not use. Such text needs the Pashto font whatever language was picked. */
export const scriptLang = (text: string | null | undefined): "ps" | undefined => (/[ټډړږښڅځڼېۍګ]/.test(text ?? "") ? "ps" : undefined);

const KEY = "ct_voice_lang";
const PHONE_KEY = "ct_voice_phone";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: ask again next time */
  }
}

export function loadVoiceLanguage(): VoiceLanguage | null {
  const v = read(KEY);
  return VOICE_LANGUAGE_ORDER.find((l) => l === v) ?? null;
}
export const saveVoiceLanguage = (l: VoiceLanguage) => write(KEY, l);
export const loadVoicePhone = () => read(PHONE_KEY) ?? "";
export const saveVoicePhone = (p: string) => write(PHONE_KEY, p);
