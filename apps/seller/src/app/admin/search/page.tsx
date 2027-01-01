'use client';
import dynamic from 'next/dynamic';

const AdminOrderSearchClient = dynamic(() => import('./_client'), { ssr: false });

export default function AdminOrderSearchPage() {
  return <AdminOrderSearchClient />;
}
