/** Shared types, filters, and query helpers for HCMUS course material search (pure). */

export type DocFilter = "all" | "exam" | "slide" | "textbook";

export interface SearchResultItem {
  title?: string;
  url: string;
  content?: string;
  detectedType: "Đề thi" | "Slide" | "Giáo trình" | "Tài liệu";
}

export const FILTER_CONFIG: Record<DocFilter, { label: string; keywords: string }> = {
  all: {
    label: "Tất cả tài liệu",
    keywords: '("đề thi" OR "giáo trình" OR "slide" OR "bài giảng" OR "tài liệu")',
  },
  exam: {
    label: "Đề thi",
    keywords: '("đề thi" OR "đề kiểm tra" OR "ngân hàng câu hỏi" OR "giữa kỳ" OR "cuối kỳ")',
  },
  slide: {
    label: "Slide bài giảng",
    keywords: '("slide" OR "bài giảng" OR "ppt" OR "pptx" OR "lecture")',
  },
  textbook: {
    label: "Giáo trình / Sách",
    keywords: '("giáo trình" OR "sách tham khảo" OR "ebook" OR "tài liệu môn")',
  },
};

export function isDocFilter(v: unknown): v is DocFilter {
  return typeof v === "string" && v in FILTER_CONFIG;
}

export function classifySearchItem(
  title = "",
  content = "",
  url = "",
): SearchResultItem["detectedType"] {
  const hay = `${title} ${content} ${url}`.toLowerCase();
  if (/đề thi|kiểm tra|\bexams?\b/.test(hay)) {
    return "Đề thi";
  }
  if (/slide|bài giảng|\bpptx?\b/.test(hay)) {
    return "Slide";
  }
  if (/giáo trình|sách|\btextbook\b/.test(hay)) {
    return "Giáo trình";
  }
  return "Tài liệu";
}

export function buildDocSearchQuery(
  subject: string,
  filter: DocFilter,
  onlyPdfOrDrive: boolean,
): string {
  const typeClause = FILTER_CONFIG[filter].keywords;
  const sourceClause = onlyPdfOrDrive
    ? '(filetype:pdf OR site:drive.google.com OR "drive.google.com")'
    : "";
  return `${subject.trim()} HCMUS ${typeClause} ${sourceClause}`.trim();
}
