import { describe, expect, it } from "vitest";
import { extractArticleLinks, extractAttachmentLinks, extractMainText, extractPdfLinks, extractPostedAt, extractTitle, pdfUploadDate } from "../extract";

const listing = `<html><body><nav><a href="/">Trang chủ</a></nav>
<a href="/tin-tuc/d/123-thong-bao-dang-ky-hoc-phan">Thông báo đăng ký học phần học kỳ 2 năm học 2026-2027</a>
<a href="https://other.edu.vn/tin-tuc/d/9">Thông báo của trường khác rất dài để vượt ngưỡng</a>
<a href="/tag/x">Thẻ</a></body></html>`;

const detail = `<html><head><title>Điều chỉnh lịch thi | Trường ĐH KHTN</title></head><body>
<header>menu</header><article><h1>Điều chỉnh lịch thi cuối kỳ</h1>
<p>TP.HCM, ngày 25 tháng 11 năm 2026</p><p>Nội dung &amp; chi tiết.</p>
<a href="/files/lich-thi.pdf">Tải lịch thi</a><script>var x=1</script></article><footer>bản quyền</footer></body></html>`;

describe("extract", () => {
  it("reads Khảo thí scanned notice dates rather than visitor counters", () => {
    const html = `<table><tr title="12-01-2026 - 12-31-2026"><td>Tháng này</td></tr></table>
      <div class="dd-postcontent clearfix"><div class="dd-article"><p><img style="width: 100%; height: 100%;" src="https://ktdbcl.hcmus.edu.vn/images/thongbao/2026-11-30-TB_SV_h_chnh_quy_chng_trnh_i_tr_nh_gi_mn_hc_HK126-27_page-0001.jpg" alt=""></p></div></div>`;
    expect(extractPostedAt(html, extractMainText(html))).toBe("2026-11-30");
  });
  it("prefers explicit published metadata to the scanned notice date", () => {
    const html = `<meta property="article:published_time" content="2026-12-01T08:00:00"><img src="/images/thongbao/2026-11-30-TB.jpg">`;
    expect(extractPostedAt(html, "")).toBe("2026-12-01");
  });
  it("does not use unrelated or invalid image dates", () => {
    expect(extractPostedAt('<img src="/images/banner/2026-11-30-test.jpg">', "")).toBeNull();
    expect(extractPostedAt('<img src="/images/thongbao/2026-02-30-TB.jpg">', "")).toBeNull();
  });
  it("falls back to the first day of a PDF upload month only when undated", () => {
    const url = "https://hcmus.edu.vn/wp-content/uploads/2026/11/quy-che.pdf";
    expect(pdfUploadDate(url)).toBe("2026-11-01");
    expect(extractPostedAt("", "ngày 25 tháng 11 năm 2026") ?? pdfUploadDate(url)).toBe("2026-11-25");
    expect(pdfUploadDate("https://hcmus.edu.vn/wp-content/uploads/2026/13/quy-che.pdf")).toBeNull();
    expect(pdfUploadDate("https://hcmus.edu.vn/wp-content/uploads/2026/11/photo.jpg")).toBeNull();
    expect(pdfUploadDate("https://hcmus.edu.vn/files/quy-che.pdf")).toBeNull();
  });
  it("keeps same-domain notice links matching the pattern", () => {
    const links = extractArticleLinks(listing, "https://www.fit.hcmus.edu.vn/tin-tuc/c/thong-bao-chung", "/tin-tuc/d/");
    expect(links.map((l) => l.url)).toEqual(["https://www.fit.hcmus.edu.vn/tin-tuc/d/123-thong-bao-dang-ky-hoc-phan"]);
  });
  it("extracts title, main text, date and PDFs", () => {
    expect(extractTitle(detail)).toBe("Điều chỉnh lịch thi cuối kỳ");
    const text = extractMainText(detail);
    expect(text).toContain("Nội dung & chi tiết.");
    expect(text).not.toContain("var x");
    expect(text).not.toContain("bản quyền");
    expect(extractPostedAt(detail, text)).toBe("2026-11-25");
    expect(extractPdfLinks(detail, "https://hcmus.edu.vn/a/b")).toEqual(["https://hcmus.edu.vn/files/lich-thi.pdf"]);
  });

  it("keeps Excel attachments of a short Khảo thí exam-schedule page", () => {
    const html = `<div class="dd-article"><p>Sinh viên xem trong file đính kèm.</p>
      <p>Sinh viên vui lòng theo dõi thông tin thường xuyên.</p>
      <a href="/attachments/article/985/LICH_THI_CUOI_KY_HK1_2627_CQUY_LINH%20TRUNG%20VA%20NVC.xlsx">
        <img src="/media/com_attachments/images/file_icons/excelx.gif"> LICH_THI.xlsx</a></div>`;
    expect(extractMainText(html).length).toBeLessThan(150);
    expect(extractAttachmentLinks(html, "https://ktdbcl.hcmus.edu.vn/index.php/cong-tac-kh-o-thi/l-ch-thi-h-c-ky/985-x")).toEqual([
      {
        url: "https://ktdbcl.hcmus.edu.vn/attachments/article/985/LICH_THI_CUOI_KY_HK1_2627_CQUY_LINH%20TRUNG%20VA%20NVC.xlsx",
        name: "LICH_THI_CUOI_KY_HK1_2627_CQUY_LINH TRUNG VA NVC.xlsx",
      },
    ]);
  });

  it("keeps Google Drive links with their label and ignores PDFs and ordinary pages", () => {
    const html = `<a href="https://drive.google.com/file/d/1tbXUrarMwrSVxnFXEc6V0ZnmQFgVUCZ3/view?usp=drivesdk">TB1493 thu hoc phi HK1 26 27</a>
      <a href="/files/quy-che.pdf">Quy chế</a><a href="/phong-dao-tao/">Phòng Đào tạo</a>`;
    expect(extractAttachmentLinks(html, "https://hcmus.edu.vn/thong-bao/")).toEqual([
      { url: "https://drive.google.com/file/d/1tbXUrarMwrSVxnFXEc6V0ZnmQFgVUCZ3/view?usp=drivesdk", name: "TB1493 thu hoc phi HK1 26 27" },
    ]);
  });
});
