'use client';
import dynamic from 'next/dynamic';

const AdminWorkClient = dynamic(() => import('./_client'), { ssr: false });

export default function AdminPage() {
  return <AdminWorkClient />;
}
