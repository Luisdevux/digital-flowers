import type { UserPublicDto } from '@digital-flowers/domain';
import { Flower2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { apiClient } from './core/api-client';
import { AtelierPage } from './features/atelier/AtelierPage';
import { LoginPage } from './features/auth/LoginPage';
import { GiftExperiencePage } from './features/experience/GiftExperiencePage';

function StudioEntry() {
  const [user, setUser] = useState<UserPublicDto | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    apiClient
      .me()
      .then((current) => {
        if (!cancelled) setUser(current);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#050406]">
        <Flower2 className="h-8 w-8 animate-pulse text-[#e8436d]" />
      </div>
    );
  }

  if (user === null) {
    return <LoginPage onAuthenticated={setUser} />;
  }

  return (
    <AtelierPage
      user={user}
      onLogout={async () => {
        await apiClient.logout();
        setUser(null);
      }}
    />
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<StudioEntry />} />
        <Route path="/g/:shareToken" element={<GiftExperiencePage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
