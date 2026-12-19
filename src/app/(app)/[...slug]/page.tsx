import type { Metadata } from "next";
import { PageNotFound } from "@/components/app-shell/page-not-found";

export const metadata: Metadata = { title: "Không tìm thấy trang" };

/** Đường dẫn lạ trong khu vực đã đăng nhập: báo không tìm thấy, vẫn giữ thanh bên */
export default function NotFoundPage() {
  return <PageNotFound />;
}
