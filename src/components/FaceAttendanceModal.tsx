import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ScanFace,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  AttendanceRecord,
  AuthUser,
  StaffFaceProfile,
  StaffOption,
  UserRole,
} from '../shared/types.ts';

interface FaceAttendanceModalProps {
  user: AuthUser;
  canManageAll: boolean;
  staffOptions: StaffOption[];
  faceProfiles: StaffFaceProfile[];
  shifts: string[];
  defaultAction: 'in' | 'out';
  initialMode?: 'clock' | 'enroll';
  onClose: () => void;
  onSuccess: (message: string) => Promise<void> | void;
  onProfilesChanged: () => Promise<void> | void;
}

interface FaceClockResponse {
  record: AttendanceRecord;
  verification: {
    faceDetected: boolean;
    matched: boolean;
    confidence: number;
    reason: string;
  };
}

function compressFileToJpegDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const maxDim = 640;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function FaceAttendanceModal({
  user,
  canManageAll,
  staffOptions,
  faceProfiles,
  shifts,
  defaultAction,
  initialMode = 'clock',
  onClose,
  onSuccess,
  onProfilesChanged,
}: FaceAttendanceModalProps) {
  const [mode, setMode] = useState<'clock' | 'enroll'>(initialMode);
  const [action, setAction] = useState<'in' | 'out'>(defaultAction);
  const [targetUserId, setTargetUserId] = useState<string>(String(user.id));
  const [shift, setShift] = useState<string>(
    user.role === UserRole.NURSE ? shifts[0] : shifts[1] || shifts[0]
  );

  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultBanner, setResultBanner] = useState<{
    title: string;
    detail: string;
    confidence?: number;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError(null);
    setCameraState('starting');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('error');
      setCameraError(
        'Camera API is not available in this browser context. You can upload a clear photo instead.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraState('active');
    } catch (err) {
      setCameraState('error');
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(
          'Camera access was blocked. Allow camera permission in your browser bar, or use Upload Photo below.'
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError('No webcam detected on this device. You can upload a clear photo instead.');
      } else {
        setCameraError('Unable to start the camera. Try again or use Upload Photo below.');
      }
    }
  }, [stopCamera]);

  useEffect(() => {
    if (!capturedPhoto) {
      void startCamera();
    }
    return () => {
      stopCamera();
    };
  }, [capturedPhoto, startCamera, stopCamera]);

  function handleClose() {
    stopCamera();
    onClose();
  }

  function captureSnapshot(): string | null {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return null;
    }
    const maxDim = 640;
    let width = video.videoWidth;
    let height = video.videoHeight;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  function handleTakeSnapshot() {
    setError(null);
    setResultBanner(null);
    const snap = captureSnapshot();
    if (!snap) {
      setError('Camera feed is still warming up. Please wait a second and try again.');
      return;
    }
    stopCamera();
    setCapturedPhoto(snap);
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setResultBanner(null);
    try {
      const dataUrl = await compressFileToJpegDataUrl(file);
      stopCamera();
      setCapturedPhoto(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process image.');
    }
  }

  const activeProfile =
    faceProfiles.find((p) => String(p.userId) === targetUserId) || null;

  const selectedStaffName =
    staffOptions.find((s) => String(s.id) === targetUserId)?.fullName || user.fullName;

  async function handleVerifyAndClock() {
    setError(null);
    setResultBanner(null);
    const photo = capturedPhoto || captureSnapshot();
    if (!photo) {
      setError('Please capture a camera snapshot or upload a photo first.');
      return;
    }
    if (!capturedPhoto) {
      stopCamera();
      setCapturedPhoto(photo);
    }

    setSubmitting(true);
    try {
      const res = await api.post<FaceClockResponse>('/api/attendance/face-clock', {
        action,
        targetUserId: canManageAll ? Number(targetUserId) : user.id,
        photoDataUrl: photo,
        shift: action === 'in' ? shift : undefined,
      });
      const timeLabel =
        action === 'in' ? res.record.checkInTime : res.record.checkOutTime;
      const summary = `${res.record.staffName} clocked ${action} at ${timeLabel} via Face Camera (${res.verification.confidence}% match).`;
      setResultBanner({
        title: `Face Verified · Clocked ${action === 'in' ? 'In' : 'Out'}`,
        detail: `${res.record.staffName} · ${timeLabel} — ${res.verification.reason}`,
        confidence: res.verification.confidence,
      });
      await onSuccess(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Face verification failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEnrollFace() {
    setError(null);
    setResultBanner(null);
    const photo = capturedPhoto || captureSnapshot();
    if (!photo) {
      setError('Please capture a camera snapshot or upload a clear portrait first.');
      return;
    }
    if (!capturedPhoto) {
      stopCamera();
      setCapturedPhoto(photo);
    }

    setSubmitting(true);
    try {
      await api.post<StaffFaceProfile>('/api/attendance/face-enroll', {
        targetUserId: canManageAll ? Number(targetUserId) : user.id,
        photoDataUrl: photo,
      });
      await onProfilesChanged();
      setResultBanner({
        title: 'Face ID Enrolled',
        detail: `Reference portrait saved for ${selectedStaffName}. Ready for Face Camera attendance.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Face enrollment failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemoveProfile() {
    if (!activeProfile) return;
    setError(null);
    setResultBanner(null);
    setRemoving(true);
    try {
      await api.delete(`/api/attendance/face-enroll/${activeProfile.userId}`);
      await onProfilesChanged();
      setResultBanner({
        title: 'Face ID Removed',
        detail: `Removed enrolled reference photo for ${activeProfile.staffName}.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove Face ID.');
    } finally {
      setRemoving(false);
    }
  }

  const canDeleteSelectedProfile =
    Boolean(activeProfile) &&
    (user.role === UserRole.ADMIN || String(user.id) === targetUserId);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center">
              <ScanFace className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">Face Camera Attendance</h3>
              <p className="text-xs text-slate-500">
                Verify staff identity by live camera for clock-in and clock-out
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Mode Tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              <button
                type="button"
                onClick={() => {
                  setMode('clock');
                  setError(null);
                  setResultBanner(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === 'clock' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Face Clock In / Out</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('enroll');
                  setError(null);
                  setResultBanner(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  mode === 'enroll' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
                <span>Enroll Face ID</span>
              </button>
            </div>

            {canManageAll && staffOptions.length > 0 && (
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                  Staff:
                </label>
                <select
                  value={targetUserId}
                  onChange={(e) => {
                    setTargetUserId(e.target.value);
                    setError(null);
                    setResultBanner(null);
                  }}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  {staffOptions.map((s) => {
                    const enrolled = faceProfiles.some((fp) => fp.userId === s.id);
                    return (
                      <option key={s.id} value={String(s.id)}>
                        {s.fullName} ({s.role}){enrolled ? ' ✓ Face ID' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          {/* Clock Controls */}
          {mode === 'clock' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Action</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAction('in')}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                      action === 'in'
                        ? 'bg-teal-50 border-teal-600 text-teal-800'
                        : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Clock In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAction('out')}
                    className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors ${
                      action === 'out'
                        ? 'bg-sky-50 border-sky-600 text-sky-800'
                        : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Clock Out</span>
                  </button>
                </div>
              </div>
              {action === 'in' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shift</label>
                  <select
                    value={shift}
                    onChange={(e) => setShift(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  >
                    {shifts.map((sh) => (
                      <option key={sh} value={sh}>
                        {sh}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Enrollment Status Notice */}
          {mode === 'clock' && !activeProfile && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex items-center justify-between gap-3">
              <div className="text-xs text-amber-900">
                <span className="font-semibold">{selectedStaffName}</span> does not have an enrolled
                Face ID yet. Enroll a quick reference photo first.
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode('enroll');
                  setError(null);
                  setResultBanner(null);
                }}
                className="px-3 py-1.5 text-xs font-medium bg-amber-700 hover:bg-amber-800 text-white rounded-lg whitespace-nowrap shrink-0"
              >
                Enroll Now
              </button>
            </div>
          )}

          {/* Camera Viewport */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            <div className="md:col-span-2">
              <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-slate-900 border border-slate-200 flex items-center justify-center">
                {capturedPhoto ? (
                  <img
                    src={capturedPhoto}
                    alt="Captured snapshot"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className="w-full h-full object-cover -scale-x-100"
                    />
                    {cameraState === 'active' && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <div className="w-44 h-56 rounded-full border-2 border-dashed border-white/80 shadow-[0_0_0_9999px_rgba(15,23,42,0.32)]" />
                      </div>
                    )}
                    {cameraState === 'starting' && (
                      <div className="absolute inset-0 bg-slate-900/80 flex flex-col items-center justify-center gap-2 text-white text-xs">
                        <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                        <span>Starting camera...</span>
                      </div>
                    )}
                    {cameraState === 'error' && (
                      <div className="absolute inset-0 bg-slate-900/90 flex flex-col items-center justify-center text-center p-6 gap-3">
                        <Camera className="w-8 h-8 text-slate-400" />
                        <p className="text-xs text-slate-200 max-w-xs leading-relaxed">
                          {cameraError}
                        </p>
                        <button
                          type="button"
                          onClick={() => void startCamera()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white/10 hover:bg-white/20 text-white rounded-lg"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Retry Camera</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {capturedPhoto ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCapturedPhoto(null);
                      setError(null);
                      setResultBanner(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retake Photo</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={cameraState !== 'active'}
                    onClick={handleTakeSnapshot}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Freeze Snapshot</span>
                  </button>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Photo</span>
                </button>
              </div>
            </div>

            {/* Reference Profile Sidebar */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
              <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                Enrolled Reference
              </p>
              {activeProfile ? (
                <>
                  <img
                    src={activeProfile.photoDataUrl}
                    alt={`${activeProfile.staffName} Face ID`}
                    className="w-full aspect-square object-cover rounded-lg border border-slate-200"
                  />
                  <div className="text-xs">
                    <p className="font-medium text-slate-900 truncate">{activeProfile.staffName}</p>
                    <p className="text-[11px] text-teal-700 font-medium mt-0.5">Face ID Active</p>
                  </div>
                  {mode === 'enroll' && canDeleteSelectedProfile && (
                    <button
                      type="button"
                      disabled={removing}
                      onClick={handleRemoveProfile}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 disabled:opacity-60 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{removing ? 'Removing...' : 'Remove Face ID'}</span>
                    </button>
                  )}
                </>
              ) : (
                <div className="aspect-square rounded-lg border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-center p-4 gap-1.5">
                  <ScanFace className="w-7 h-7 text-slate-300" />
                  <p className="text-xs font-medium text-slate-600">Not Enrolled</p>
                  <p className="text-[11px] text-slate-400">
                    Center one face in good lighting to enroll
                  </p>
                </div>
              )}
            </div>
          </div>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {resultBanner && (
            <div className="p-3.5 rounded-xl bg-teal-50 border border-teal-200 flex items-start justify-between gap-3 text-xs text-teal-900">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-teal-600" />
                <div>
                  <p className="font-semibold">{resultBanner.title}</p>
                  <p className="text-teal-800 mt-0.5">{resultBanner.detail}</p>
                </div>
              </div>
              {typeof resultBanner.confidence === 'number' && (
                <span className="font-mono font-semibold text-teal-800 whitespace-nowrap">
                  {resultBanner.confidence}%
                </span>
              )}
            </div>
          )}

          {/* Footer Actions */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              {mode === 'clock'
                ? 'Look straight at the camera in clear lighting.'
                : 'Re-enrolling replaces the previous reference photo.'}
            </p>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Close
              </button>
              {mode === 'clock' ? (
                <button
                  type="button"
                  disabled={submitting || !activeProfile || (!capturedPhoto && cameraState !== 'active')}
                  onClick={handleVerifyAndClock}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying Face...</span>
                    </>
                  ) : (
                    <>
                      <ScanFace className="w-4 h-4" />
                      <span>Verify &amp; Clock {action === 'in' ? 'In' : 'Out'}</span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting || (!capturedPhoto && cameraState !== 'active')}
                  onClick={handleEnrollFace}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-lg"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Validating Face...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-4 h-4" />
                      <span>{activeProfile ? 'Update Face ID' : 'Save Face ID'}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
