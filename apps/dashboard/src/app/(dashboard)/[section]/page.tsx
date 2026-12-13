import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SectionView } from "@/components/sections/section-view";
import { findSection } from "@/lib/sections";

type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: findSection((await params).section)?.label };
}

export default async function SectionPage({ params }: Props) {
  const { section } = await params;
  if (!findSection(section)) notFound();
  return <SectionView slug={section} />;
}
