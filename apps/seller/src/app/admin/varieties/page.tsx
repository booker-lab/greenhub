'use client';
import dynamic from 'next/dynamic';

const AdminVarietiesClient = dynamic(() => import('./_client'), { ssr: false });

export default function AdminVarietiesPage() {
  return <AdminVarietiesClient />;
}
