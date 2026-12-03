'use client';

import { useParams } from 'next/navigation';
import { Editor } from '@/components/Editor';

export default function WorkbookPage() {
  const params = useParams<{ id: string }>();
  return <Editor key={params.id} workbookId={params.id} />;
}
