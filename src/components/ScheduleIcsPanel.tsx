import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Clock,
  Download,
  FileSpreadsheet,
  ImageUp,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { formatVnDate } from "@/lib/core/dates";
import {
  CAMPUS_INFO,
  CS2_HALF_SHIFTS,
  DAY_LABELS,
  SAMPLE_EXAM_TEXT,
  SAMPLE_TIMETABLE_TEXT,
  detectScheduleConflicts,
  formatPeriodRange,
  generateIcs,
  getExamCountdown,
  maxPeriodForCampus,
  parsePortalScheduleText,
  resolveCs2HalfShift,
  resolvePeriodTimes,
  timeToMinutes,
  type Campus,
  type ClassSession,
  type DayOfWeek,
  type ExamItem,
  type HalfShiftStart,
} from "@/lib/core/schedule";

const STORAGE_KEY = "usbot.schedule.v1";

const COURSE_COLORS = [
  "border-sky-500/50 bg-sky-50 text-sky-950 dark:bg-sky-950/50 dark:text-sky-100",
  "border-emerald-500/50 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100",
  "border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100",
  "border-violet-500/50 bg-violet-50 text-violet-950 dark:bg-violet-950/50 dark:text-violet-100",
  "border-rose-500/50 bg-rose-50 text-rose-950 dark:bg-rose-950/50 dark:text-rose-100",
  "border-teal-500/50 bg-teal-50 text-teal-950 dark:bg-teal-950/50 dark:text-teal-100",
];

function colorForCourse(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return COURSE_COLORS[Math.abs(hash) % COURSE_COLORS.length] ?? COURSE_COLORS[0]!;
}

function defaultMondayIso(): string {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const day = vn.getUTCDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  vn.setUTCDate(vn.getUTCDate() + diffToMon);
  return vn.toISOString().slice(0, 10);
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface StoredDraft {
  classes: ClassSession[];
  exams: ExamItem[];
  defaultCampus: Campus;
  semesterStartDate: string;
  semesterWeeks: number;
}

const GRID_START_HOUR = 7;
const GRID_END_HOUR = 21;
const HOUR_HEIGHT_PX = 46;
const GRID_HOURS = Array.from({ length: GRID_END_HOUR - GRID_START_HOUR + 1 }, (_, i) => GRID_START_HOUR + i);

export function ScheduleIcsPanel() {
  const [rawText, setRawText] = useState("");
  const [defaultCampus, setDefaultCampus] = useState<Campus>("CS2");
  const [semesterStartDate, setSemesterStartDate] = useState<string>(defaultMondayIso);
  const [semesterWeeks, setSemesterWeeks] = useState<number>(15);
  const [classReminderMinutes, setClassReminderMinutes] = useState<string>("15");
  const [examReminderMinutes, setExamReminderMinutes] = useState<string>("60");
  const [examDayBefore, setExamDayBefore] = useState<boolean>(true);

  const [classes, setClasses] = useState<ClassSession[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [previewTab, setPreviewTab] = useState<string>("classes");

  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [now, setNow] = useState<Date>(() => new Date());
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Hydrate saved draft once on mount
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<StoredDraft> | null;
      if (!saved) return;
      if (Array.isArray(saved.classes)) setClasses(saved.classes);
      if (Array.isArray(saved.exams)) setExams(saved.exams);
      if (saved.defaultCampus === "CS1" || saved.defaultCampus === "CS2") setDefaultCampus(saved.defaultCampus);
      if (typeof saved.semesterStartDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(saved.semesterStartDate)) {
        setSemesterStartDate(saved.semesterStartDate);
      }
      if (typeof saved.semesterWeeks === "number" && saved.semesterWeeks >= 1 && saved.semesterWeeks <= 30) {
        setSemesterWeeks(saved.semesterWeeks);
      }
    } catch {
      /* ignore storage errors */
    }
  }, []);

  // Persist draft
  useEffect(() => {
    try {
      const payload: StoredDraft = { classes, exams, defaultCampus, semesterStartDate, semesterWeeks };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* ignore storage errors */
    }
  }, [classes, exams, defaultCampus, semesterStartDate, semesterWeeks]);

  // Refresh exam countdown every minute
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const conflicts = useMemo(() => detectScheduleConflicts(classes), [classes]);
  const conflictIds = useMemo(() => {
    const ids = new Set<string>();
    for (const c of conflicts) {
      ids.add(c.firstId);
      ids.add(c.secondId);
    }
    return ids;
  }, [conflicts]);

  const sortedExams = useMemo(
    () =>
      [...exams].sort((a, b) =>
        `${a.examDate} ${a.startTime}`.localeCompare(`${b.examDate} ${b.startTime}`),
      ),
    [exams],
  );

  const activeDays: DayOfWeek[] = useMemo(() => {
    const hasSunday = classes.some((c) => c.enabled && c.dayOfWeek === 8);
    return hasSunday ? [2, 3, 4, 5, 6, 7, 8] : [2, 3, 4, 5, 6, 7];
  }, [classes]);

  function handleParse(textToParse: string, mode: "replace" | "append" = "replace") {
    const trimmed = textToParse.trim();
    if (!trimmed) {
      setStatusNotice("Hãy dán bảng thời khóa biểu hoặc lịch thi từ Portal trước khi phân tích.");
      return;
    }
    const parsed = parsePortalScheduleText(trimmed, { defaultCampus });
    setParseWarnings(parsed.warnings);
    if (parsed.detectedStartDate) {
      setSemesterStartDate(parsed.detectedStartDate);
    }

    if (parsed.classes.length === 0 && parsed.exams.length === 0) {
      setStatusNotice("Chưa nhận diện được dòng TKB hoặc lịch thi nào. Bạn có thể thử nút mẫu hoặc thêm dòng thủ công.");
      return;
    }

    if (mode === "append") {
      setClasses((prev) => [...prev, ...parsed.classes]);
      setExams((prev) => [...prev, ...parsed.exams]);
    } else {
      if (parsed.classes.length > 0 && parsed.exams.length === 0) {
        setClasses(parsed.classes);
        setPreviewTab("classes");
      } else if (parsed.exams.length > 0 && parsed.classes.length === 0) {
        setExams(parsed.exams);
        setPreviewTab("exams");
      } else {
        setClasses(parsed.classes);
        setExams(parsed.exams);
        setPreviewTab(parsed.classes.length > 0 ? "classes" : "exams");
      }
    }

    setStatusNotice(
      `Đã nhận diện ${parsed.classes.length} buổi học và ${parsed.exams.length} lịch thi. Bạn có thể chỉnh sửa trực tiếp ở bảng bên dưới.`,
    );
  }

  async function processImageFile(file: File) {
    if (!file.type.startsWith("image/")) {
      setOcrError("Vui lòng chọn tệp hình ảnh (PNG, JPG, WEBP).");
      return;
    }
    setOcrError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      setImagePreview(dataUrl);
      setOcrBusy(true);
      try {
        const res = await fetch("/api/schedule-ocr", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageDataUrl: dataUrl }),
        });
        const data = (await res.json()) as { text?: string; error?: string };
        if (!res.ok || !data.text) {
          setOcrError(data.error ?? "Không trích xuất được văn bản từ ảnh.");
          return;
        }
        setRawText(data.text);
        handleParse(data.text, "replace");
      } catch {
        setOcrError("Không kết nối được dịch vụ OCR ảnh. Bạn có thể nhìn ảnh xem trước và dán/nhập tay.");
      } finally {
        setOcrBusy(false);
      }
    };
    reader.readAsDataURL(file);
  }

  function onFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void processImageFile(file);
    e.target.value = "";
  }

  function onPasteInBox(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void processImageFile(file);
          return;
        }
      }
    }
  }

  function updateClass(id: string, patch: Partial<ClassSession>) {
    setClasses((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        const next: ClassSession = { ...row, ...patch };
        // Recompute clock times whenever campus, period, or half-shift changes
        if (
          patch.campus !== undefined ||
          patch.startPeriod !== undefined ||
          patch.endPeriod !== undefined ||
          patch.isHalfShift !== undefined
        ) {
          if (next.campus === "CS2" && next.isHalfShift) {
            const half = CS2_HALF_SHIFTS.find((s) => s.startPeriod === next.startPeriod) ?? CS2_HALF_SHIFTS[0]!;
            next.startPeriod = half.startPeriod;
            next.endPeriod = half.endPeriod;
            next.startTime = half.startTime;
            next.endTime = half.endTime;
          } else {
            next.isHalfShift = false;
            const maxP = maxPeriodForCampus(next.campus);
            const sp = Math.max(1, Math.min(maxP, Math.round(next.startPeriod)));
            const ep = Math.max(sp, Math.min(maxP, Math.round(next.endPeriod)));
            next.startPeriod = sp;
            next.endPeriod = ep;
            const resolved = resolvePeriodTimes(next.campus, sp, ep);
            if (resolved) {
              next.startTime = resolved.startTime;
              next.endTime = resolved.endTime;
            }
          }
        }
        return next;
      }),
    );
  }

  function addEmptyClass() {
    const times = resolvePeriodTimes(defaultCampus, 1, 3) ?? { startTime: "07:00", endTime: "09:30" };
    setClasses((prev) => [
      ...prev,
      {
        id: `cls-${Date.now()}`,
        courseCode: "",
        courseName: "Môn học mới",
        group: "",
        dayOfWeek: 2,
        campus: defaultCampus,
        startPeriod: 1,
        endPeriod: 3,
        isHalfShift: false,
        startTime: times.startTime,
        endTime: times.endTime,
        room: "",
        weeks: null,
        startDate: null,
        endDate: null,
        note: "",
        enabled: true,
      },
    ]);
    setPreviewTab("classes");
  }

  function updateExam(id: string, patch: Partial<ExamItem>) {
    setExams((prev) => prev.map((ex) => (ex.id === id ? { ...ex, ...patch } : ex)));
  }

  function addEmptyExam() {
    setExams((prev) => [
      ...prev,
      {
        id: `exam-${Date.now()}`,
        courseCode: "",
        courseName: "Môn thi mới",
        group: "",
        examDate: semesterStartDate,
        startTime: "07:30",
        endTime: "09:00",
        room: "",
        campus: defaultCampus,
        examType: "Tự luận",
        note: "",
        enabled: true,
      },
    ]);
    setPreviewTab("exams");
  }

  function handleExport(kind: "all" | "classes" | "exams") {
    const includeClasses = kind !== "exams";
    const includeExams = kind !== "classes";
    const ics = generateIcs({
      classes,
      exams,
      semesterStartDate,
      semesterWeeks,
      classReminderMinutes: classReminderMinutes === "none" ? null : Number(classReminderMinutes),
      examReminderMinutes: examReminderMinutes === "none" ? null : Number(examReminderMinutes),
      examDayBeforeReminder: examDayBefore,
      includeClasses,
      includeExams,
    });
    const suffix = kind === "all" ? "tkb-lichthi" : kind === "classes" ? "tkb" : "lich-thi";
    downloadTextFile(`hcmus-${suffix}.ics`, ics);
  }

  const enabledClassCount = classes.filter((c) => c.enabled).length;
  const enabledExamCount = exams.filter((e) => e.enabled).length;

  return (
    <div className="space-y-4">
      {/* 1. Import & Configuration Card */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg">
                <CalendarDays className="h-5 w-5 text-red-600" />
                Nhập Thời khóa biểu &amp; Lịch thi Portal HCMUS
              </CardTitle>
              <CardDescription className="mt-1">
                Dán bảng trực tiếp từ Portal HCMUS hoặc tải ảnh chụp màn hình. Toàn bộ tính giờ học và xuất{" "}
                <code>.ics</code> chạy trực tiếp trên trình duyệt.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setRawText(SAMPLE_TIMETABLE_TEXT);
                  handleParse(SAMPLE_TIMETABLE_TEXT, "replace");
                }}
              >
                <FileSpreadsheet className="h-4 w-4" />
                Thử mẫu TKB
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setRawText(SAMPLE_EXAM_TEXT);
                  handleParse(SAMPLE_EXAM_TEXT, "replace");
                }}
              >
                <Clock className="h-4 w-4" />
                Thử mẫu Lịch thi
              </Button>
              {(classes.length > 0 || exams.length > 0 || rawText) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setRawText("");
                    setClasses([]);
                    setExams([]);
                    setParseWarnings([]);
                    setStatusNotice(null);
                    setImagePreview(null);
                    setOcrError(null);
                  }}
                >
                  Xóa hết
                </Button>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            {/* Paste textarea + image upload */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="portal-paste">Dán bảng text hoặc Ctrl+V ảnh chụp Portal</Label>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={onFileChange}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={ocrBusy}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImageUp className="h-4 w-4" />
                    {ocrBusy ? "Đang đọc ảnh…" : "Tải ảnh Portal"}
                  </Button>
                </div>
              </div>

              <Textarea
                id="portal-paste"
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                onPaste={onPasteInBox}
                rows={6}
                placeholder={`Dán bảng copy từ Portal HCMUS (TKB hoặc Lịch thi) vào đây...\nVí dụ:\nCSC10001\tNhập môn lập trình\t24CTT1\t2\t1\t3\tE302\tLinh Trung\nHoặc: CSC10002 | Kỹ thuật lập trình | T4(6-8.5) - F203 - CS2`}
                className="font-mono text-xs"
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" onClick={() => handleParse(rawText, "replace")}>
                  <Sparkles className="h-4 w-4" />
                  Phân tích &amp; thay bảng xem trước
                </Button>
                <Button type="button" variant="outline" onClick={() => handleParse(rawText, "append")}>
                  <Plus className="h-4 w-4" />
                  Nối thêm vào bảng hiện tại
                </Button>
              </div>

              {imagePreview && (
                <div className="rounded-lg border bg-muted/30 p-3">
                  <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                      <Upload className="h-3.5 w-3.5" />
                      Ảnh chụp đã tải lên {ocrBusy ? "(đang nhận dạng bảng…)" : ""}
                    </span>
                    <button type="button" className="underline" onClick={() => setImagePreview(null)}>
                      Ẩn ảnh
                    </button>
                  </div>
                  <img
                    src={imagePreview}
                    alt="Ảnh chụp thời khóa biểu hoặc lịch thi HCMUS"
                    className="max-h-56 w-full rounded border object-contain bg-background"
                  />
                </div>
              )}

              {ocrError && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Lưu ý khi đọc ảnh</AlertTitle>
                  <AlertDescription>{ocrError}</AlertDescription>
                </Alert>
              )}

              {statusNotice && (
                <Alert>
                  <AlertDescription>{statusNotice}</AlertDescription>
                </Alert>
              )}

              {parseWarnings.length > 0 && (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Một số dòng cần kiểm tra</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc pl-4 text-xs">
                      {parseWarnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {/* Settings & HCMUS Period Reference */}
            <div className="space-y-3">
              <div className="rounded-lg border bg-muted/30 p-3.5 space-y-3">
                <p className="text-sm font-semibold">Cấu hình lịch &amp; xuất .ics</p>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="default-campus" className="text-xs">
                      Cơ sở mặc định
                    </Label>
                    <Select value={defaultCampus} onValueChange={(v) => setDefaultCampus(v as Campus)}>
                      <SelectTrigger id="default-campus">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="CS1">CS1 (Nguyễn Văn Cừ)</SelectItem>
                        <SelectItem value="CS2">CS2 (Linh Trung)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="semester-weeks" className="text-xs">
                      Số tuần học
                    </Label>
                    <Input
                      id="semester-weeks"
                      type="number"
                      min={1}
                      max={30}
                      value={semesterWeeks}
                      onChange={(e) => setSemesterWeeks(Math.max(1, Math.min(30, Number(e.target.value) || 15)))}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="semester-start" className="text-xs">
                      Ngày bắt đầu HK (Tuần 1)
                    </Label>
                    <Input
                      id="semester-start"
                      type="date"
                      value={semesterStartDate}
                      onChange={(e) => setSemesterStartDate(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="class-alarm" className="text-xs">
                      Nhắc trước buổi học
                    </Label>
                    <Select value={classReminderMinutes} onValueChange={setClassReminderMinutes}>
                      <SelectTrigger id="class-alarm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Không nhắc</SelectItem>
                        <SelectItem value="10">10 phút</SelectItem>
                        <SelectItem value="15">15 phút</SelectItem>
                        <SelectItem value="30">30 phút</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <label className="flex cursor-pointer items-center gap-2">
                    <Checkbox checked={examDayBefore} onCheckedChange={(v) => setExamDayBefore(v === true)} />
                    <span>Nhắc lịch thi trước 1 ngày</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">Trước giờ thi:</span>
                    <Select value={examReminderMinutes} onValueChange={setExamReminderMinutes}>
                      <SelectTrigger className="h-7 w-24 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Không</SelectItem>
                        <SelectItem value="30">30 phút</SelectItem>
                        <SelectItem value="60">60 phút</SelectItem>
                        <SelectItem value="120">2 giờ</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* Standard HCMUS schedule reference */}
              <div className="rounded-lg border p-3 text-xs space-y-1.5 bg-background">
                <p className="font-semibold text-foreground">Bảng giờ học chuẩn HCMUS (từ 26/02/2024)</p>
                <p className="text-muted-foreground">
                  <b className="text-foreground">CS1 (NVC):</b> Sáng 1–6 (07:00–12:10, nghỉ 10p sau t.3) · Chiều 7–12
                  (12:50–18:00, nghỉ 10p sau t.9) · Tối 13–15 (18:00–20:30).
                </p>
                <p className="text-muted-foreground">
                  <b className="text-foreground">CS2 (Linh Trung):</b> Sáng 1–5 (07:30–11:50, nghỉ 10p sau t.3) · Chiều
                  6–10 (12:40–17:00, nghỉ 10p sau t.8).
                </p>
                <p className="text-muted-foreground">
                  <b className="text-foreground">Ca 2.5 tiết (CS2):</b> 1 → 07:30–09:35 · 3.5 → 09:45–11:50 · 6 →
                  12:40–14:45 · 8.5 → 14:55–17:00.
                </p>
              </div>
            </div>
          </div>

          {/* Export action bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant="secondary">{enabledClassCount} buổi học/tuần</Badge>
              <Badge variant="secondary">{enabledExamCount} lịch thi</Badge>
              {conflicts.length > 0 && <Badge variant="destructive">{conflicts.length} trùng giờ</Badge>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={enabledClassCount === 0 && enabledExamCount === 0}
                onClick={() => handleExport("all")}
              >
                <Download className="h-4 w-4" />
                Tải file .ics (Google Calendar)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={enabledClassCount === 0}
                onClick={() => handleExport("classes")}
              >
                Chỉ TKB (.ics)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={enabledExamCount === 0}
                onClick={() => handleExport("exams")}
              >
                Chỉ Lịch thi (.ics)
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Cách đưa vào Google Calendar: Mở <b>calendar.google.com</b> → Cài đặt (⚙) → <b>Nhập và xuất</b> → Chọn file{" "}
            <code>.ics</code> vừa tải → Nhấn <b>Nhập</b>.
          </p>
        </CardContent>
      </Card>

      {/* 2. Editable Preview Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">Bảng xem trước &amp; chỉnh sửa</CardTitle>
              <CardDescription>
                Chỉnh trực tiếp cơ sở, tiết học hoặc ca 2.5 tiết — giờ học và lưới tuần sẽ tự động cập nhật.
              </CardDescription>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={addEmptyClass}>
                <Plus className="h-4 w-4" />
                Thêm buổi học
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={addEmptyExam}>
                <Plus className="h-4 w-4" />
                Thêm lịch thi
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-3">
          {conflicts.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Phát hiện trùng giờ học ({conflicts.length})</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4 text-xs">
                  {conflicts.map((cf, i) => (
                    <li key={i}>{cf.reason}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          <Tabs value={previewTab} onValueChange={setPreviewTab}>
            <TabsList>
              <TabsTrigger value="classes">Thời khóa biểu ({classes.length})</TabsTrigger>
              <TabsTrigger value="exams">Lịch thi ({exams.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="classes" className="mt-3">
              {classes.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Chưa có buổi học nào. Hãy dán bảng TKB ở trên hoặc nhấn &ldquo;Thử mẫu TKB&rdquo;.
                </p>
              ) : (
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">Xuất</TableHead>
                        <TableHead className="min-w-[180px]">Môn học</TableHead>
                        <TableHead className="w-28">Thứ</TableHead>
                        <TableHead className="w-28">Cơ sở</TableHead>
                        <TableHead className="min-w-[210px]">Tiết / Ca học</TableHead>
                        <TableHead className="w-28">Giờ học</TableHead>
                        <TableHead className="w-28">Phòng</TableHead>
                        <TableHead className="w-12"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {classes.map((c) => {
                        const isConflict = conflictIds.has(c.id);
                        const maxP = maxPeriodForCampus(c.campus);
                        return (
                          <TableRow key={c.id} className={isConflict ? "bg-destructive/5" : undefined}>
                            <TableCell>
                              <Checkbox
                                checked={c.enabled}
                                aria-label={`Chọn ${c.courseName}`}
                                onCheckedChange={(v) => updateClass(c.id, { enabled: v === true })}
                              />
                            </TableCell>
                            <TableCell className="space-y-1">
                              <div className="flex gap-1.5">
                                <Input
                                  value={c.courseCode}
                                  placeholder="Mã MH"
                                  className="h-8 w-24 font-mono text-xs"
                                  onChange={(e) => updateClass(c.id, { courseCode: e.target.value })}
                                />
                                <Input
                                  value={c.group}
                                  placeholder="Nhóm"
                                  className="h-8 w-20 text-xs"
                                  onChange={(e) => updateClass(c.id, { group: e.target.value })}
                                />
                              </div>
                              <Input
                                value={c.courseName}
                                placeholder="Tên môn học"
                                className="h-8 text-xs font-medium"
                                onChange={(e) => updateClass(c.id, { courseName: e.target.value })}
                              />
                            </TableCell>
                            <TableCell>
                              <Select
                                value={String(c.dayOfWeek)}
                                onValueChange={(v) => updateClass(c.id, { dayOfWeek: Number(v) as DayOfWeek })}
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {([2, 3, 4, 5, 6, 7, 8] as DayOfWeek[]).map((d) => (
                                    <SelectItem key={d} value={String(d)}>
                                      {DAY_LABELS[d]}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <Select
                                value={c.campus}
                                onValueChange={(v) => updateClass(c.id, { campus: v as Campus })}
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="CS1">CS1 (NVC)</SelectItem>
                                  <SelectItem value="CS2">CS2 (LT)</SelectItem>
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell className="space-y-1.5">
                              {c.campus === "CS2" && (
                                <Select
                                  value={c.isHalfShift ? String(c.startPeriod) : "standard"}
                                  onValueChange={(v) => {
                                    if (v === "standard") {
                                      updateClass(c.id, {
                                        isHalfShift: false,
                                        startPeriod: Math.max(1, Math.round(c.startPeriod)),
                                        endPeriod: Math.min(10, Math.max(1, Math.round(c.endPeriod))),
                                      });
                                    } else {
                                      const sp = Number(v) as HalfShiftStart;
                                      const shift = CS2_HALF_SHIFTS.find((s) => s.startPeriod === sp);
                                      if (shift) {
                                        updateClass(c.id, {
                                          isHalfShift: true,
                                          startPeriod: shift.startPeriod,
                                          endPeriod: shift.endPeriod,
                                        });
                                      }
                                    }
                                  }}
                                >
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="standard">Tiết chuẩn (1–10)</SelectItem>
                                    {CS2_HALF_SHIFTS.map((s) => (
                                      <SelectItem key={s.startPeriod} value={String(s.startPeriod)}>
                                        {s.label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}

                              {!c.isHalfShift ? (
                                <div className="flex items-center gap-1 text-xs">
                                  <span className="text-muted-foreground">Tiết</span>
                                  <Input
                                    type="number"
                                    min={1}
                                    max={maxP}
                                    value={c.startPeriod}
                                    className="h-7 w-14 text-center text-xs"
                                    onChange={(e) =>
                                      updateClass(c.id, { startPeriod: Number(e.target.value) || 1 })
                                    }
                                  />
                                  <span>–</span>
                                  <Input
                                    type="number"
                                    min={1}
                                    max={maxP}
                                    value={c.endPeriod}
                                    className="h-7 w-14 text-center text-xs"
                                    onChange={(e) => updateClass(c.id, { endPeriod: Number(e.target.value) || 1 })}
                                  />
                                </div>
                              ) : (
                                <p className="text-[11px] text-muted-foreground">
                                  {resolveCs2HalfShift(c.startPeriod)
                                    ? `Ca 2.5 tiết bắt đầu từ ${c.startPeriod}`
                                    : ""}
                                </p>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant={isConflict ? "destructive" : "outline"} className="font-mono text-xs">
                                {c.startTime}–{c.endTime}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              <Input
                                value={c.room}
                                placeholder="Phòng"
                                className="h-8 text-xs"
                                onChange={(e) => updateClass(c.id, { room: e.target.value })}
                              />
                            </TableCell>
                            <TableCell>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Xóa buổi học"
                                onClick={() => setClasses((prev) => prev.filter((x) => x.id !== c.id))}
                              >
                                <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>

            <TabsContent value="exams" className="mt-3">
              {exams.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Chưa có lịch thi nào. Hãy dán bảng Lịch thi ở trên hoặc nhấn &ldquo;Thử mẫu Lịch thi&rdquo;.
                </p>
              ) : (
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">Xuất</TableHead>
                        <TableHead className="min-w-[180px]">Môn thi</TableHead>
                        <TableHead className="w-36">Ngày thi</TableHead>
                        <TableHead className="w-48">Giờ thi</TableHead>
                        <TableHead className="w-28">Cơ sở</TableHead>
                        <TableHead className="w-24">Phòng</TableHead>
                        <TableHead className="w-28">Hình thức</TableHead>
                        <TableHead className="w-12"></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {exams.map((ex) => (
                        <TableRow key={ex.id}>
                          <TableCell>
                            <Checkbox
                              checked={ex.enabled}
                              aria-label={`Chọn lịch thi ${ex.courseName}`}
                              onCheckedChange={(v) => updateExam(ex.id, { enabled: v === true })}
                            />
                          </TableCell>
                          <TableCell className="space-y-1">
                            <Input
                              value={ex.courseCode}
                              placeholder="Mã MH"
                              className="h-8 w-28 font-mono text-xs"
                              onChange={(e) => updateExam(ex.id, { courseCode: e.target.value })}
                            />
                            <Input
                              value={ex.courseName}
                              placeholder="Tên môn thi"
                              className="h-8 text-xs font-medium"
                              onChange={(e) => updateExam(ex.id, { courseName: e.target.value })}
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              type="date"
                              value={ex.examDate}
                              className="h-8 text-xs"
                              onChange={(e) => updateExam(ex.id, { examDate: e.target.value })}
                            />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Input
                                type="time"
                                value={ex.startTime}
                                className="h-8 text-xs"
                                onChange={(e) => updateExam(ex.id, { startTime: e.target.value })}
                              />
                              <span>–</span>
                              <Input
                                type="time"
                                value={ex.endTime}
                                className="h-8 text-xs"
                                onChange={(e) => updateExam(ex.id, { endTime: e.target.value })}
                              />
                            </div>
                          </TableCell>
                          <TableCell>
                            <Select
                              value={ex.campus}
                              onValueChange={(v) => updateExam(ex.id, { campus: v as Campus })}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="CS1">CS1 (NVC)</SelectItem>
                                <SelectItem value="CS2">CS2 (LT)</SelectItem>
                              </SelectContent>
                            </Select>
                          </TableCell>
                          <TableCell>
                            <Input
                              value={ex.room}
                              placeholder="Phòng"
                              className="h-8 text-xs"
                              onChange={(e) => updateExam(ex.id, { room: e.target.value })}
                            />
                          </TableCell>
                          <TableCell>
                            <Input
                              value={ex.examType}
                              placeholder="Hình thức"
                              className="h-8 text-xs"
                              onChange={(e) => updateExam(ex.id, { examType: e.target.value })}
                            />
                          </TableCell>
                          <TableCell>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Xóa lịch thi"
                              onClick={() => setExams((prev) => prev.filter((x) => x.id !== ex.id))}
                            >
                              <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {/* 3. Weekly Timetable Grid + 4. Exam Countdown */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        {/* Weekly Timetable Grid */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Lưới Thời khóa biểu tuần (07:00 – 21:00)</CardTitle>
            <CardDescription>
              Hiển thị theo giờ thực tế của CS1 và CS2 (bao gồm cả ca 2.5 tiết tại Linh Trung).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <div className="min-w-[640px]">
                {/* Header row */}
                <div
                  className="grid border-b pb-2 text-xs font-semibold text-muted-foreground"
                  style={{ gridTemplateColumns: `56px repeat(${activeDays.length}, minmax(0, 1fr))` }}
                >
                  <div className="text-center">Giờ</div>
                  {activeDays.map((d) => (
                    <div key={d} className="text-center text-foreground">
                      {DAY_LABELS[d]}
                    </div>
                  ))}
                </div>

                {/* Body timeline */}
                <div
                  className="relative grid"
                  style={{
                    gridTemplateColumns: `56px repeat(${activeDays.length}, minmax(0, 1fr))`,
                    height: `${(GRID_END_HOUR - GRID_START_HOUR) * HOUR_HEIGHT_PX}px`,
                  }}
                >
                  {/* Hour labels column */}
                  <div className="relative border-r">
                    {GRID_HOURS.slice(0, -1).map((h, i) => (
                      <div
                        key={h}
                        className="absolute right-2 -translate-y-1/2 text-[11px] font-mono text-muted-foreground"
                        style={{ top: `${i * HOUR_HEIGHT_PX}px` }}
                      >
                        {String(h).padStart(2, "0")}:00
                      </div>
                    ))}
                  </div>

                  {/* Day columns */}
                  {activeDays.map((day) => {
                    const dayClasses = classes.filter((c) => c.enabled && c.dayOfWeek === day);
                    return (
                      <div key={day} className="relative border-r last:border-r-0">
                        {GRID_HOURS.slice(0, -1).map((h, i) => (
                          <div
                            key={h}
                            className="absolute inset-x-0 border-t border-dashed border-border/70"
                            style={{ top: `${i * HOUR_HEIGHT_PX}px` }}
                          />
                        ))}

                        {dayClasses.map((c) => {
                          const sMin = timeToMinutes(c.startTime);
                          const eMin = timeToMinutes(c.endTime);
                          if (!Number.isFinite(sMin) || !Number.isFinite(eMin) || eMin <= sMin) return null;
                          const topPx = ((sMin - GRID_START_HOUR * 60) / 60) * HOUR_HEIGHT_PX;
                          const heightPx = Math.max(32, ((eMin - sMin) / 60) * HOUR_HEIGHT_PX);
                          const isConflict = conflictIds.has(c.id);
                          const colorCls = colorForCourse(c.courseCode || c.courseName);

                          return (
                            <div
                              key={c.id}
                              style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                              className={`absolute inset-x-1 overflow-hidden rounded-md border p-1.5 text-[11px] leading-tight shadow-xs ${colorCls} ${
                                isConflict ? "ring-2 ring-destructive" : ""
                              }`}
                              title={`${c.courseCode ? `${c.courseCode} - ` : ""}${c.courseName} (${c.startTime}–${c.endTime}, ${c.room || "Chưa rõ phòng"}, ${c.campus})`}
                            >
                              <div className="flex items-center justify-between gap-1 font-semibold">
                                <span className="truncate">{c.courseCode || c.courseName}</span>
                                <span className="shrink-0 rounded bg-background/70 px-1 text-[10px]">
                                  {c.campus}
                                </span>
                              </div>
                              <p className="truncate font-medium">{c.courseName}</p>
                              <p className="truncate text-[10px] opacity-85">
                                {c.startTime}–{c.endTime}
                                {c.room ? ` · ${c.room}` : ""}
                              </p>
                              <p className="truncate text-[10px] opacity-75">{formatPeriodRange(c)}</p>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Exam Countdown Panel */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4 text-red-600" />
              Đếm ngược lịch thi
            </CardTitle>
            <CardDescription>Tự động sắp xếp theo ngày thi gần nhất (giờ Việt Nam UTC+7).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {sortedExams.filter((e) => e.enabled).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Chưa có lịch thi nào được bật. Dán bảng Lịch thi hoặc thêm thủ công để theo dõi đếm ngược.
              </p>
            ) : (
              sortedExams
                .filter((e) => e.enabled)
                .map((ex) => {
                  const cd = getExamCountdown(ex, now);
                  const badgeVariant =
                    cd.status === "ongoing" || cd.status === "today"
                      ? "destructive"
                      : cd.status === "upcoming" && cd.daysLeft <= 3
                        ? "default"
                        : cd.status === "past"
                          ? "outline"
                          : "secondary";

                  return (
                    <div
                      key={ex.id}
                      className={`rounded-lg border p-3 text-sm transition-colors ${
                        cd.status === "today" || cd.status === "ongoing"
                          ? "border-red-600/60 bg-red-50/60 dark:bg-red-950/30"
                          : cd.status === "past"
                            ? "opacity-65"
                            : "bg-card"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold leading-snug">
                            {ex.courseCode ? `${ex.courseCode} · ` : ""}
                            {ex.courseName}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {formatVnDate(ex.examDate)} · {ex.startTime}–{ex.endTime}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {ex.room ? `Phòng ${ex.room} · ` : ""}
                            {CAMPUS_INFO[ex.campus].shortLabel}
                            {ex.examType ? ` · ${ex.examType}` : ""}
                          </p>
                        </div>
                        <Badge variant={badgeVariant} className="shrink-0">
                          {cd.label}
                        </Badge>
                      </div>
                    </div>
                  );
                })
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
