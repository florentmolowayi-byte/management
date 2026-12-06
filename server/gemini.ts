import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const MODEL_NAME = 'gemini-4-hydrogen';
const REQUEST_TIMEOUT_MS = 25_000;
const RETRY_DELAYS_MS = [1500, 3500];

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'AI assistant is not configured. Please check GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isNonRetryableError(message: string): boolean {
  const upper = message.toUpperCase();
  return (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('PERMISSION_DENIED') ||
    upper.includes('INVALID_ARGUMENT') ||
    upper.includes('NOT_FOUND') ||
    upper.includes('400') ||
    upper.includes('401') ||
    upper.includes('403') ||
    upper.includes('404')
  );
}

function isTransientError(message: string): boolean {
  const upper = message.toUpperCase();
  return (
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('DEADLINE_EXCEEDED') ||
    upper.includes('TIMEOUT') ||
    upper.includes('ABORT') ||
    upper.includes('FETCH FAILED') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('429') ||
    upper.includes('500') ||
    upper.includes('502') ||
    upper.includes('503') ||
    upper.includes('504') ||
    upper.includes('EMPTY RESPONSE')
  );
}

function formatFriendlyGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Upstream AI service error.';
  const upper = raw.toUpperCase();
  if (upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED') || upper.includes('403') || upper.includes('401')) {
    return 'AI service authentication failed. Please check GEMINI_API_KEY in Settings > Secrets.';
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429')) {
    return 'AI service rate limit reached. Please wait a moment and try again, or select a billing-enabled key in Settings > Secrets.';
  }
  if (upper.includes('UNAVAILABLE') || upper.includes('503') || upper.includes('502') || upper.includes('504')) {
    return 'AI service is temporarily busy. Please try again in a moment.';
  }
  if (upper.includes('TIMEOUT') || upper.includes('ABORT') || upper.includes('DEADLINE_EXCEEDED')) {
    return 'AI reply timed out before completing. Please try again.';
  }
  if (upper.includes('NOT_FOUND') || upper.includes('404')) {
    return 'Configured AI model was not found or is temporarily unavailable.';
  }
  return raw.length > 220 ? `${raw.slice(0, 217)}...` : raw;
}

export type AiReplyTriggerKind =
  | 'unacknowledged_message'
  | 'unacknowledged_request'
  | 'instant_or_manual';

export interface AppointmentAiContext {
  hospitalName: string;
  hospitalPhone: string;
  hospitalAddress: string;
  appointmentCode: string;
  appointmentDate: string;
  appointmentTime: string;
  durationMinutes: number;
  status: string;
  reason: string;
  notes: string | null;
  patientName: string;
  doctorName: string;
  doctorSpecialty: string;
  departmentName: string;
  doctorAvailability: string;
  triggerKind?: AiReplyTriggerKind;
  elapsedMinutes?: number;
  customClinicNote?: string;
  conversation: Array<{
    senderName: string;
    senderRole: string;
    message: string;
    createdAt: string;
  }>;
}

export async function generateAppointmentAiReply(ctx: AppointmentAiContext): Promise<string> {
  const ai = getGeminiClient();

  const triggerKind: AiReplyTriggerKind = ctx.triggerKind || 'instant_or_manual';
  const priorAiCount = ctx.conversation.filter((m) => m.senderRole === 'ai_assistant').length;
  const lastHumanMessage = [...ctx.conversation]
    .reverse()
    .find((m) => m.senderRole !== 'ai_assistant');

  const isStaffSender =
    Boolean(lastHumanMessage) &&
    lastHumanMessage!.senderRole !== 'patient' &&
    lastHumanMessage!.senderRole !== 'doctor';

  const threadText =
    ctx.conversation.length > 0
      ? ctx.conversation
          .map((m) => `[${m.senderRole.toUpperCase()} - ${m.senderName}]: ${m.message}`)
          .join('\n')
      : '(No prior messages yet — this is an automated status acknowledgement for a newly requested appointment.)';

  const triggerContextLine =
    triggerKind === 'unacknowledged_request'
      ? `The patient (${ctx.patientName}) submitted a Pending appointment request${ctx.elapsedMinutes ? ` about ${ctx.elapsedMinutes} minutes ago` : ''}, and ${ctx.doctorName} has not yet acknowledged or confirmed it. Send a polite interim acknowledgement and status update on behalf of ${ctx.doctorName}'s office confirming the request is received and pending doctor review.`
      : triggerKind === 'unacknowledged_message'
        ? `${lastHumanMessage ? `${lastHumanMessage.senderName} (${lastHumanMessage.senderRole})` : 'The patient'} sent a message${ctx.elapsedMinutes ? ` about ${ctx.elapsedMinutes} minutes ago` : ''} that ${ctx.doctorName} has not yet acknowledged or seen. Send a polite, directly relevant interim reply on behalf of ${ctx.doctorName}'s office.`
        : isStaffSender
          ? `A clinic staff member (${lastHumanMessage!.senderName}, ${lastHumanMessage!.senderRole}) just posted a message in ${ctx.patientName}'s appointment thread while ${ctx.doctorName} has not yet seen it. Reply directly to ${lastHumanMessage!.senderName} with a brief, helpful interim status update.`
          : `You are replying directly to the latest message from ${lastHumanMessage?.senderName || ctx.patientName} because ${ctx.doctorName} has not seen it yet.`;

  const systemInstruction = [
    `You are the official appointment assistant for ${ctx.hospitalName}.`,
    triggerContextLine,
    `Guidelines:`,
    `1. Reply concisely (2 to 4 short, natural sentences) in a warm, polite, professional healthcare tone.`,
    `2. Match the language of the latest human message (e.g., English, Turkish, French, etc.). If there is no message yet, reply in English.`,
    `3. Address the person who actually sent the latest message (${isStaffSender ? lastHumanMessage!.senderName : ctx.patientName}). Directly respond to what they said (greet back if they said hello, answer their scheduling/preparation question if they asked one).`,
    `4. Clearly disclose that this is an automated interim update while ${ctx.doctorName} has not yet personally reviewed the message/request, and confirm it remains queued for ${ctx.doctorName}.`,
    priorAiCount > 0
      ? `5. IMPORTANT: An earlier automated AI message already shared full boilerplate details in this thread. Do NOT repeat the exact same paragraph or arrival note verbatim—keep this follow-up brief, natural, and focused on the latest message.`
      : `5. Include accurate details from the appointment context (appointment code, date/time, current status, department, and front-desk phone ${ctx.hospitalPhone} if urgent rescheduling is needed).`,
    `6. NEVER claim a Pending appointment is clinically confirmed unless its status is actually Confirmed, and NEVER invent medical diagnoses or prescribe medications.`,
    `7. If someone describes severe or emergency symptoms (e.g., chest pain, severe shortness of breath, fainting, heavy bleeding), advise calling emergency services or going to the nearest emergency department immediately.`,
    priorAiCount === 0 && ctx.customClinicNote?.trim()
      ? `8. Include or weave in this clinic note when relevant: "${ctx.customClinicNote.trim()}"`
      : '',
    `9. Return plain conversational text only (no markdown headers, bold markers, or code blocks).`,
  ]
    .filter(Boolean)
    .join('\n');

  const prompt = [
    `Hospital: ${ctx.hospitalName}`,
    `Phone: ${ctx.hospitalPhone}`,
    `Address: ${ctx.hospitalAddress}`,
    `Appointment Code: ${ctx.appointmentCode}`,
    `Patient: ${ctx.patientName}`,
    `Assigned Doctor: ${ctx.doctorName} (${ctx.doctorSpecialty}, ${ctx.departmentName})`,
    `Doctor Availability: ${ctx.doctorAvailability}`,
    `Scheduled Date & Time: ${ctx.appointmentDate} at ${ctx.appointmentTime} (${ctx.durationMinutes} min)`,
    `Current Appointment Status: ${ctx.status}`,
    `Reason for Visit: ${ctx.reason}`,
    ctx.notes ? `Scheduling Notes: ${ctx.notes}` : '',
    lastHumanMessage
      ? `Latest Human Message From: ${lastHumanMessage.senderName} (${lastHumanMessage.senderRole})`
      : '',
    '',
    'Conversation History:',
    threadText,
    '',
    triggerKind === 'unacknowledged_request'
      ? `Write a polite automated appointment request acknowledgement/status update on behalf of ${ctx.doctorName}'s office:`
      : `Write a natural, concise interim reply directly addressing the latest message while awaiting acknowledgement from ${ctx.doctorName}:`,
  ]
    .filter(Boolean)
    .join('\n');

  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const text = response.text?.trim();
      if (!text) {
        throw new Error('The AI assistant returned an empty response. Please try again.');
      }
      return text;
    } catch (err) {
      lastError = err;
      const message = err instanceof Error ? err.message : String(err);
      if (isNonRetryableError(message)) {
        break;
      }
      if (attempt < RETRY_DELAYS_MS.length && isTransientError(message)) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }
      break;
    }
  }

  throw new Error(formatFriendlyGeminiError(lastError));
}

const DATA_URL_IMAGE_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const MAX_FACE_IMAGE_BYTES = 1_500_000; // ~1.5 MB decoded ceiling

export function parseFaceImageDataUrl(dataUrl: unknown): { mimeType: string; base64: string } {
  if (typeof dataUrl !== 'string') {
    throw new Error('A captured camera photo is required.');
  }
  const trimmed = dataUrl.trim();
  const match = DATA_URL_IMAGE_RE.exec(trimmed);
  if (!match) {
    throw new Error('Invalid image format. Please capture a JPEG, PNG, or WebP photo.');
  }
  const mimeType = match[1];
  const base64 = match[2];
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes < 1000) {
    throw new Error('Captured photo appears blank or corrupted. Please try again.');
  }
  if (estimatedBytes > MAX_FACE_IMAGE_BYTES) {
    throw new Error('Image is too large. Please capture a standard webcam snapshot (under 1.5 MB).');
  }
  return { mimeType, base64 };
}

export interface FaceEnrollmentCheckResult {
  valid: boolean;
  faceCount: number;
  qualityNote: string;
}

export async function validateSingleFaceEnrollment(
  photoDataUrl: string
): Promise<FaceEnrollmentCheckResult> {
  const { mimeType, base64 } = parseFaceImageDataUrl(photoDataUrl);
  const ai = getGeminiClient();

  try {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: [
        {
          inlineData: {
            mimeType,
            data: base64,
          },
        },
        {
          text:
            'Inspect this staff face enrollment photo for a hospital attendance kiosk. ' +
            'Determine whether there is a single, clearly visible, unobstructed human face suitable as a reference photo. ' +
            'Return strict JSON with keys: valid (boolean), faceCount (integer), qualityNote (short 1-sentence reason).',
        },
      ],
      config: {
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const raw = response.text?.trim();
    if (!raw) {
      throw new Error('Empty verification response.');
    }
    const parsed = JSON.parse(raw) as Partial<FaceEnrollmentCheckResult>;
    const faceCount = typeof parsed.faceCount === 'number' ? parsed.faceCount : parsed.valid ? 1 : 0;
    const valid = Boolean(parsed.valid) && faceCount === 1;
    const qualityNote =
      typeof parsed.qualityNote === 'string' && parsed.qualityNote.trim()
        ? parsed.qualityNote.trim()
        : valid
          ? 'Clear single face detected.'
          : 'Please position one clear, well-lit face inside the camera guide.';
    return { valid, faceCount, qualityNote };
  } catch (err) {
    throw new Error(formatFriendlyGeminiError(err));
  }
}

export interface FaceVerificationResult {
  faceDetected: boolean;
  matched: boolean;
  confidence: number;
  reason: string;
}

export async function verifyStaffFaceWithGemini(
  referenceDataUrl: string,
  captureDataUrl: string,
  staffName: string
): Promise<FaceVerificationResult> {
  const ref = parseFaceImageDataUrl(referenceDataUrl);
  const cap = parseFaceImageDataUrl(captureDataUrl);
  const ai = getGeminiClient();

  try {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: [
        {
          text: `Image 1 is the enrolled hospital reference portrait for staff member "${staffName}".`,
        },
        {
          inlineData: {
            mimeType: ref.mimeType,
            data: ref.base64,
          },
        },
        {
          text: 'Image 2 is the live attendance camera snapshot just taken.',
        },
        {
          inlineData: {
            mimeType: cap.mimeType,
            data: cap.base64,
          },
        },
        {
          text:
            'Compare the human face in Image 2 against the enrolled reference portrait in Image 1 for hospital shift attendance. ' +
            'Account for normal differences in lighting, slight angle, glasses, or expression, while rejecting clearly different people, blank frames, covered faces, or missing faces. ' +
            'Return strict JSON with keys: ' +
            'faceDetected (boolean — true if a real human face is visible in Image 2), ' +
            'matched (boolean — true ONLY if Image 2 appears to be the same person as Image 1), ' +
            'confidence (integer 0 to 100 — match confidence score; 0 if no face or clearly different person), ' +
            'reason (short 1-sentence plain-language explanation).',
        },
      ],
      config: {
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const raw = response.text?.trim();
    if (!raw) {
      throw new Error('Empty verification response.');
    }
    const parsed = JSON.parse(raw) as Partial<FaceVerificationResult>;
    const faceDetected = Boolean(parsed.faceDetected);
    const confidenceRaw = typeof parsed.confidence === 'number' ? Math.round(parsed.confidence) : 0;
    const confidence = Math.max(0, Math.min(100, confidenceRaw));
    const matched = faceDetected && Boolean(parsed.matched) && confidence >= 70;
    const reason =
      typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim()
        : matched
          ? 'Face matched enrolled staff profile.'
          : faceDetected
            ? 'Captured face did not match the enrolled profile.'
            : 'No clear face detected in the camera snapshot.';

    return { faceDetected, matched, confidence, reason };
  } catch (err) {
    throw new Error(formatFriendlyGeminiError(err));
  }
}

