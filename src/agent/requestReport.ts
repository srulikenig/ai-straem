import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';
import { getStore, type TranscriptTurn, type User } from '../db.js';
import type { Logger } from '../logger.js';
import { summarizeCall, transcribeCall } from './transcribe.js';

export type { TranscriptTurn };

/** One call, boiled down to what the person it was for needs to act on it. */
export interface RequestReport {
  caller: string | null;
  /** Set when the caller's number is in the owner's contacts. */
  contactName: string | null;
  callId: string | null;
  startedAt: Date;
  durationMs: number;
  /** A two-word headline, written after the call; null until then or when it failed. */
  summary: string | null;
  /** What the bot saved with save_answer. */
  answers: Record<string, string>;
  transcript: TranscriptTurn[];
  /** The mixed recording, or null when recording is off. */
  recording: string | null;
}

/** Field names the prompts ask for, in the order a reader wants them. */
export const ANSWER_LABELS: Record<string, string> = {
  caller_name: 'שם',
  message: 'ההודעה',
  request: 'הפנייה',
  urgency: 'דחיפות',
  callback_phone: 'טלפון לחזרה',
  callback_time: 'זמן נוח לחזור',
};

function from(r: RequestReport): string {
  const number = r.caller ?? 'מספר חסוי';
  return r.contactName ? `${r.contactName} (${number})` : number;
}

export function formatReport(r: RequestReport): string {
  const when = r.startedAt.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' });
  const seconds = Math.round(r.durationMs / 1000);
  const known = Object.keys(ANSWER_LABELS).filter((k) => r.answers[k]);
  const other = Object.keys(r.answers).filter((k) => !(k in ANSWER_LABELS));

  const lines = [
    ...(r.summary ? [r.summary, ''] : []),
    `פנייה חדשה מ-${from(r)}`,
    `${when} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} דקות`,
    '',
    ...known.map((k) => `${ANSWER_LABELS[k]}: ${r.answers[k]}`),
    ...other.map((k) => `${k}: ${r.answers[k]}`),
    ...(known.length + other.length === 0 ? ['(הבוט לא שמר פרטים — ראה תמלול)'] : []),
    '',
    'תמלול:',
    ...r.transcript.map((t) => `${t.role === 'caller' ? 'מתקשר' : 'בוט'}: ${t.text.trim()}`),
  ];
  return lines.join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The same report for a mail client: the headline first, the saved details as
 * a table, and the transcript as alternating turns so the caller's words are
 * easy to pick out. Inline styles only — mail clients drop everything else.
 */
export function formatReportHtml(r: RequestReport): string {
  const when = r.startedAt.toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' });
  const seconds = Math.round(r.durationMs / 1000);
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const known = Object.keys(ANSWER_LABELS).filter((k) => r.answers[k]);
  const other = Object.keys(r.answers).filter((k) => !(k in ANSWER_LABELS));
  const fields: [string, string][] = [...known.map((k): [string, string] => [ANSWER_LABELS[k]!, r.answers[k]!]), ...other.map((k): [string, string] => [k, r.answers[k]!])];

  const row = ([label, value]: [string, string]) =>
    `<tr><td style="padding:4px 0 4px 16px;color:#6b7280;white-space:nowrap;vertical-align:top">${esc(label)}</td><td style="padding:4px 0;white-space:pre-wrap">${esc(value)}</td></tr>`;
  const turn = (t: TranscriptTurn) => {
    const caller = t.role === 'caller';
    return `<div style="margin:0 0 8px;padding:8px 12px;border-radius:8px;background:${caller ? '#eef4f1' : '#f6f6f4'};border-right:3px solid ${caller ? '#2f5d50' : '#c9c9c4'}"><div style="font-size:12px;color:#6b7280;margin-bottom:2px">${caller ? 'מתקשר' : 'מענה'}</div><div style="white-space:pre-wrap${caller ? ';font-weight:bold' : ''}">${esc(t.text.trim())}</div></div>`;
  };

  return [
    '<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:640px">',
    r.summary ? `<div style="font-size:24px;font-weight:bold;margin:0 0 6px">${esc(r.summary)}</div>` : '',
    `<div style="margin:0 0 2px">פנייה חדשה מ-<span dir="auto">${esc(from(r))}</span></div>`,
    `<div style="color:#6b7280;font-size:13px;margin:0 0 16px">${esc(when)} · ${duration} דקות</div>`,
    fields.length
      ? `<table style="border-collapse:collapse;margin:0 0 16px" cellpadding="0" cellspacing="0">${fields.map(row).join('')}</table>`
      : '<div style="margin:0 0 16px;color:#6b7280">הבוט לא שמר פרטים — ראה תמלול.</div>',
    '<div style="font-weight:bold;margin:0 0 8px">תמלול</div>',
    r.transcript.length ? r.transcript.map(turn).join('') : '<div style="color:#6b7280">אין תמלול.</div>',
    '</div>',
  ].join('');
}

export function reportSubject(r: RequestReport): string {
  const who = r.answers['caller_name'] ?? r.contactName ?? r.caller ?? 'מספר חסוי';
  const what = r.answers['message'] ?? r.answers['request'];
  const urgent = r.answers['urgency']?.includes('דחוף') && !r.answers['urgency'].includes('לא') ? 'דחוף · ' : '';
  // With a headline the subject is scannable in the inbox; the message itself is one click away.
  if (r.summary) return `${urgent}${r.summary} · ${who}`;
  return `${urgent}פנייה מ${who}${what ? `: ${what.length > 60 ? `${what.slice(0, 60)}…` : what}` : ''}`;
}

/** The headline a call gets when the caller hung up without leaving anything. */
export const MISSED_CALL_SUMMARY = 'שיחה שנותקה';

/** A call where the caller never spoke and nothing was saved is not a request. */
export function hasRequest(r: RequestReport): boolean {
  return Object.keys(r.answers).length > 0 || r.transcript.some((t) => t.role === 'caller' && t.text.trim());
}

/**
 * Hands a finished call's request on: the log, the owner's request history,
 * report.txt beside the recording, and the owner's inbox when SMTP is set up.
 */
export async function deliverReport(r: RequestReport, recordingDir: string | null, owner: User, log: Logger): Promise<void> {
  if (!hasRequest(r)) {
    // Still listed, so the owner sees who rang and hung up. No transcription
    // and no email: there is nothing to read, and an inbox full of them is noise.
    log.info('no request in this call; saving it as a missed call');
    try {
      getStore().insertRequest({
        userId: owner.id,
        callId: r.callId,
        caller: r.caller,
        contactName: r.contactName,
        startedAt: r.startedAt.toISOString(),
        durationMs: r.durationMs,
        summary: MISSED_CALL_SUMMARY,
        answers: r.answers,
        transcript: r.transcript,
        recording: r.recording,
      });
    } catch (err) {
      log.error({ err }, 'failed to save the missed call');
    }
    return;
  }
  if (config.stt.enabled && r.recording) {
    const transcript = await transcribeCall(
      {
        recording: r.recording,
        callerRecording: recordingDir ? join(recordingDir, 'caller.wav') : null,
        live: r.transcript,
        names: [owner.name, r.contactName ?? ''],
      },
      log,
    );
    if (transcript) r = { ...r, transcript };
  }
  // After the transcription, so the headline is written from the better text.
  if (config.stt.summary && config.gemini.apiKey) r = { ...r, summary: await summarizeCall(r.transcript, r.answers, log) };
  const text = formatReport(r);
  log.info({ report: text, answers: r.answers, recording: r.recording, owner: owner.id }, 'request report');

  let requestId: number | null = null;
  try {
    requestId = getStore().insertRequest({
      userId: owner.id,
      callId: r.callId,
      caller: r.caller,
      contactName: r.contactName,
      startedAt: r.startedAt.toISOString(),
      durationMs: r.durationMs,
      summary: r.summary,
      answers: r.answers,
      transcript: r.transcript,
      recording: r.recording,
    });
  } catch (err) {
    log.error({ err }, 'failed to save the request');
  }

  if (recordingDir) {
    try {
      await writeFile(join(recordingDir, 'report.txt'), text);
    } catch (err) {
      log.error({ err }, 'failed to write the request report');
    }
  }

  const to = owner.notifyEmail || config.email.to;
  if (config.email.host && to && (await emailReport(r, text, to, log)) && requestId !== null) {
    getStore().markEmailed(requestId);
  }
}

let transport: Transporter | null = null;

async function emailReport(r: RequestReport, text: string, to: string, log: Logger): Promise<boolean> {
  const e = config.email;
  transport ??= nodemailer.createTransport({
    host: e.host!,
    port: e.port,
    secure: e.secure,
    ...(e.user && e.pass ? { auth: { user: e.user, pass: e.pass } } : {}),
  });
  try {
    const info = await transport.sendMail({
      from: e.from ?? undefined,
      to,
      ...(e.replyTo ? { replyTo: e.replyTo } : {}),
      subject: reportSubject(r),
      text,
      // Plain text renders left-to-right in most clients; Hebrew needs dir=rtl.
      html: formatReportHtml(r),
      attachments: r.recording ? [{ filename: 'call.wav', path: r.recording }] : [],
    });
    log.info({ messageId: info.messageId, to }, 'request report emailed');
    return true;
  } catch (err) {
    log.error({ err }, 'failed to email the request report');
    return false;
  }
}
