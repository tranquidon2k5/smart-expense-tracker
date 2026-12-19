"use client";

import { SearchX } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/provider";
import { shellMessages } from "@/i18n/messages/shell";

/** Đường dẫn không khớp trang nào: giữ khung app (thanh bên, ghi nhanh) để người dùng đi tiếp */
export function PageNotFound() {
  const t = useT(shellMessages).notFound;
  return (
    <div className="mx-auto flex min-h-[60svh] max-w-[1600px] flex-col px-4 py-6 md:px-6 xl:px-8">
      <h1 className="sr-only">{t.heading}</h1>
      <EmptyState
        icon={SearchX}
        title={t.title}
        description={t.text}
        action={
          <Button asChild>
            <Link href="/">{t.back}</Link>
          </Button>
        }
      />
    </div>
  );
}
