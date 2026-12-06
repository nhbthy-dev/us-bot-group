import { useState } from "react";

const TAVILY_API_KEY = "tvly-3XOr8r-paLhV5PKHIm9jJyaNSbk3h1jmqOZ8a0lAxWLPi123m";

type DocFilter = "all" | "exam" | "slide" | "textbook";

interface SearchResultItem {
  title?: string;
  url: string;
  content?: string;
  detectedType: "Đề thi" | "Slide" | "Giáo trình" | "Tài liệu";
}

const FILTER_CONFIG: Record<
  DocFilter,
  { label: string; keywords: string }
> = {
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

function classifyItem(title = "", content = "", url = ""): SearchResultItem["detectedType"] {
  const hay = `${title} ${content} ${url}`.toLowerCase();
  if (hay.includes("đề thi") || hay.includes("kiểm tra") || hay.includes("exam")) {
    return "Đề thi";
  }
  if (hay.includes("slide") || hay.includes("bài giảng") || hay.includes("ppt")) {
    return "Slide";
  }
  if (hay.includes("giáo trình") || hay.includes("sách") || hay.includes("textbook")) {
    return "Giáo trình";
  }
  return "Tài liệu";
}

function getDomain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export default function DocumentSearchModule() {
  const [subject, setSubject] = useState("");
  const [docFilter, setDocFilter] = useState<DocFilter>("all");
  const [onlyPdfOrDrive, setOnlyPdfOrDrive] = useState(false);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function runSearch(selectedFilter: DocFilter, rawSubject: string) {
    const cleanSubject = rawSubject.trim();
    if (!cleanSubject) {
      setError("Nhập tên môn học trước nhé (ví dụ: Vi tích phân 1B, Toán rời rạc, Cấu trúc dữ liệu).");
      return;
    }

    setLoading(true);
    setError("");
    setResults([]);

    const typeClause = FILTER_CONFIG[selectedFilter].keywords;
    const sourceClause = onlyPdfOrDrive
      ? '(filetype:pdf OR site:drive.google.com OR "drive.google.com")'
      : "";

    const queryText = `${cleanSubject} HCMUS ${typeClause} ${sourceClause}`.trim();

    try {
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          api_key: TAVILY_API_KEY,
          query: queryText,
          max_results: 10,
          search_depth: "advanced",
          include_answer: false,
        }),
      });

      if (!response.ok) {
        throw new Error("Không gọi được Tavily API. Kiểm tra lại API Key hoặc kết nối mạng.");
      }

      const data = await response.json();
      const rawItems = Array.isArray(data.results) ? data.results : [];

      // Loại link trùng và gán nhãn loại tài liệu cho từng kết quả
      const seenUrls = new Set<string>();
      const mapped: SearchResultItem[] = [];

      for (const item of rawItems) {
        if (!item?.url || seenUrls.has(item.url)) continue;
        seenUrls.add(item.url);
        mapped.push({
          title: item.title,
          url: item.url,
          content: item.content,
          detectedType: classifyItem(item.title, item.content, item.url),
        });
      }

      if (mapped.length === 0) {
        setError("Chưa tìm thấy kết quả phù hợp. Thử bỏ tick 'Chỉ PDF / Google Drive' hoặc đổi tên môn.");
      } else {
        setResults(mapped);
      }
    } catch (err: any) {
      setError(err?.message || "Có lỗi xảy ra khi tìm kiếm.");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runSearch(docFilter, subject);
  }

  function handleFilterClick(nextFilter: DocFilter) {
    setDocFilter(nextFilter);
    if (subject.trim()) {
      void runSearch(nextFilter, subject);
    }
  }

  return (
    <div className="my-4 p-4 rounded-xl border border-slate-300 bg-white shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-base text-slate-900 dark:text-slate-100">
          Tìm kiếm đề thi, slide & giáo trình HCMUS
        </div>
        <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={onlyPdfOrDrive}
            onChange={(e) => setOnlyPdfOrDrive(e.target.checked)}
            className="rounded"
          />
          Ưu tiên PDF / Google Drive
        </label>
      </div>

      {/* Thanh nút lọc loại tài liệu: bấm là tự tìm lại theo loại đó nếu đã nhập môn */}
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(FILTER_CONFIG) as DocFilter[]).map((key) => {
          const active = docFilter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => handleFilterClick(key)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                active
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-slate-50 text-slate-700 border-slate-300 hover:border-blue-500 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700"
              }`}
            >
              {FILTER_CONFIG[key].label}
            </button>
          );
        })}
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Nhập tên môn (VD: Vi tích phân 1B, Toán rời rạc, Cấu trúc dữ liệu)..."
          className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 bg-slate-50 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-700"
        />

        <button
          type="submit"
          disabled={loading}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-50"
        >
          {loading ? "Đang tìm..." : "Tìm tài liệu"}
        </button>
      </form>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {results.length > 0 && (
        <div className="text-xs text-slate-500">
          Tìm thấy {results.length} nguồn (đang lọc theo: <b>{FILTER_CONFIG[docFilter].label}</b>)
        </div>
      )}

      <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
        {results.map((item, idx) => (
          <div
            key={`${item.url}-${idx}`}
            className="p-3 rounded-lg border border-slate-200 bg-slate-50 space-y-1 dark:bg-slate-800/70 dark:border-slate-700"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="font-medium text-sm text-slate-900 dark:text-slate-100">
                {item.title || "Tài liệu tham khảo"}
              </div>
              <span className="shrink-0 px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[11px] font-semibold dark:bg-blue-950 dark:text-blue-200">
                {item.detectedType}
              </span>
            </div>

            {item.content && (
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                {item.content}
              </p>
            )}

            <div className="flex items-center justify-between gap-2 pt-1 text-xs">
              <span className="text-slate-500 truncate">{getDomain(item.url)}</span>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 text-blue-600 hover:underline font-medium dark:text-blue-400"
              >
                Mở link tài liệu ↗
              </a>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}