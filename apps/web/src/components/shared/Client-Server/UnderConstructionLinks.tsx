'use client';
import Link from "next/link";
import { useRouter } from "next/navigation";
import React from "react";

const UnderConstructionLinks = () => {
    const router : ReturnType<typeof useRouter> = useRouter();
  return (
    <div>
      <div className="mt-6 flex items-center gap-4">
        <Link href="/">Home</Link>
        <button type="button" onClick={() => router.back()}>
          Go Back
        </button>
      </div>
    </div>
  );
};

export default UnderConstructionLinks;
