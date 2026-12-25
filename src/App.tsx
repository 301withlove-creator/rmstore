/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Loader2 } from 'lucide-react';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import type {
  ApiKeyRecord,
  DashboardTab,
  DeviceRecord,
  GatewaySettingsRecord,
  HostConfig,
  OtpLogRecord,
  OtpTemplateRecord,
  UserProfile,
} from './types';
import { LandingPage } from './components/LandingPage';
import { DashboardLayout } from './components/DashboardLayout';
import { OverviewView } from './components/OverviewView';
import { DevicesView } from './components/DevicesView';
import { OtpPlaygroundView } from './components/OtpPlaygroundView';
import { ApiKeysView } from './components/ApiKeysView';
import { ApiDocsView } from './components/ApiDocsView';
import { UsersView } from './components/UsersView';
import { LogsView } from './components/LogsView';

function buildFallbackHostConfig(): HostConfig {
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'http://localhost:3000';
  let protocol = 'https';
  let host = 'localhost:3000';
  try {
    const parsed = new URL(origin);
    protocol = parsed.protocol.replace(':', '');
    host = parsed.host;
  } catch {
    // Keep defaults
  }
  return {
    appName: 'NusaOTP',
    baseUrl: origin,
    apiBaseUrl: `${origin}/api/v1`,
    hosting: { protocol, host },
    endpoints: {
      health: `${origin}/api/health`,
      status: `${origin}/api/v1/status`,
      sendOtp: `${origin}/api/v1/otp/send`,
      verifyOtp: `${origin}/api/v1/otp/verify`,
      sendMessage: `${origin}/api/v1/messages/send`,
      devices: `${origin}/api/v1/devices`,
    },
  };
}

export default function App() {
  const [hostConfig, setHostConfig] = useState<HostConfig>(buildFallbackHostConfig);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [dataLoading, setDataLoading] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [templates, setTemplates] = useState<OtpTemplateRecord[]>([]);
  const [logs, setLogs] = useState<OtpLogRecord[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [settings, setSettings] = useState<GatewaySettingsRecord | null>(null);
  const [recentRawKey, setRecentRawKey] = useState<string | null>(null);

  // Dynamically fetch hosted baseUrl from Express server
  useEffect(() => {
    let active = true;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HostConfig | null) => {
        if (active && data?.apiBaseUrl && data?.endpoints?.sendOtp) {
          setHostConfig(data);
        }
      })
      .catch(() => {
        // Fallback already populated from window.location.origin
      });
    return () => {
      active = false;
    };
  }, []);

  // Auth readiness gate
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setUserProfile(null);
        setProfileReady(false);
        setIsAdmin(false);
        setDevices([]);
        setApiKeys([]);
        setTemplates([]);
        setLogs([]);
        setAllUsers([]);
        setRecentRawKey(null);
      }
    });
    return unsubscribe;
  }, []);

  const syncKeysToServer = useCallback(
    async (keys: ApiKeyRecord[], devList: DeviceRecord[]) => {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      try {
        const token = await currentUser.getIdToken();
        const deviceWebhookMap = new Map(devList.map((d) => [d.deviceId, d.webhookUrl || '']));
        await fetch('/api/sync/keys', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            keys: keys
              .filter((k) => k.ownerId === currentUser.uid)
              .map((k) => ({
                keyId: k.keyId,
                name: k.name,
                keyHash: k.keyHash,
                deviceId: k.deviceId,
                allowedOrigins: k.allowedOrigins,
                scopes: k.scopes,
                rateLimitPerMinute: k.rateLimitPerMinute,
                status: k.status,
                webhookUrl: deviceWebhookMap.get(k.deviceId) || undefined,
              })),
          }),
        });
      } catch {
        // Non-blocking sync; will retry on next refresh
      }
    },
    []
  );

  const bootstrapUser = useCallback(async (activeUser: User) => {
    setDataLoading(true);
    setProfileReady(false);
    const uid = activeUser.uid;
    try {
      const userRef = doc(db, 'users', uid);
      let profileSnap;
      try {
        profileSnap = await getDoc(userRef);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${uid}`);
      }

      const isBootstrap =
        activeUser.emailVerified &&
        (activeUser.email || '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();

      if (!profileSnap.exists()) {
        const displayName = (
          activeUser.displayName ||
          activeUser.email?.split('@')[0] ||
          'Pengguna'
        ).slice(0, 120);
        const photoURL = activeUser.photoURL ? activeUser.photoURL.slice(0, 500) : undefined;
        const payload = {
          uid,
          email: (activeUser.email || '').slice(0, 200),
          displayName,
          ...(photoURL ? { photoURL } : {}),
          role: isBootstrap ? 'admin' : 'user',
          status: 'active',
          monthlyQuota: 1000,
          otpSentThisMonth: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        try {
          await setDoc(userRef, payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
        }
        setUserProfile({
          uid,
          email: payload.email,
          displayName,
          photoURL,
          role: isBootstrap ? 'admin' : 'user',
          status: 'active',
          monthlyQuota: 1000,
          otpSentThisMonth: 0,
        });
      } else {
        setUserProfile(profileSnap.data() as UserProfile);
      }

      let adminFlag = isBootstrap;
      if (!adminFlag) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', uid));
          adminFlag = adminSnap.exists();
        } catch {
          adminFlag = false;
        }
      }
      setIsAdmin(adminFlag);

      try {
        const settingsSnap = await getDoc(doc(db, 'gatewaySettings', 'global'));
        if (settingsSnap.exists()) {
          setSettings(settingsSnap.data() as GatewaySettingsRecord);
        }
      } catch {
        // Optional global settings doc may not exist yet
      }
      setProfileReady(true);
    } finally {
      setDataLoading(false);
    }
  }, []);

  const uid = user?.uid || '';

  useEffect(() => {
    if (authReady && user) {
      void bootstrapUser(user);
    }
  }, [authReady, uid, bootstrapUser]);

  // Real-time Firestore listeners (24/7 live cloud sync, strictly bounded & cleaned up)
  useEffect(() => {
    if (!authReady || !uid || !profileReady) return;
    const unsubs: Array<() => void> = [];

    // Live own profile updates (role/status/quota changes reflected immediately)
    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          if (snap.exists()) {
            setUserProfile(snap.data() as UserProfile);
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`)
      )
    );

    const devQuery = isAdmin
      ? query(collection(db, 'devices'), limit(100))
      : query(collection(db, 'devices'), where('ownerId', '==', uid), limit(100));
    unsubs.push(
      onSnapshot(
        devQuery,
        (snap) => {
          setDevices(snap.docs.map((d) => d.data() as DeviceRecord));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'devices')
      )
    );

    const keyQuery = isAdmin
      ? query(collection(db, 'apiKeys'), limit(100))
      : query(collection(db, 'apiKeys'), where('ownerId', '==', uid), limit(100));
    unsubs.push(
      onSnapshot(
        keyQuery,
        (snap) => {
          setApiKeys(snap.docs.map((d) => d.data() as ApiKeyRecord));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'apiKeys')
      )
    );

    const tplQuery = isAdmin
      ? query(collection(db, 'otpTemplates'), limit(100))
      : query(collection(db, 'otpTemplates'), where('ownerId', '==', uid), limit(100));
    unsubs.push(
      onSnapshot(
        tplQuery,
        (snap) => {
          setTemplates(snap.docs.map((d) => d.data() as OtpTemplateRecord));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'otpTemplates')
      )
    );

    const logQuery = isAdmin
      ? query(collection(db, 'otpLogs'), limit(100))
      : query(collection(db, 'otpLogs'), where('ownerId', '==', uid), limit(100));
    unsubs.push(
      onSnapshot(
        logQuery,
        (snap) => {
          const sorted = snap.docs
            .map((d) => d.data() as OtpLogRecord)
            .sort((a, b) => {
              const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
              const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
              return tb - ta;
            });
          setLogs(sorted);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'otpLogs')
      )
    );

    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), limit(100)),
          (snap) => {
            setAllUsers(snap.docs.map((d) => d.data() as UserProfile));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'users')
        )
      );
    } else {
      setAllUsers([]);
    }

    return () => {
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [authReady, uid, profileReady, isAdmin]);

  // Keep Express API key hash registry synced whenever keys or device webhooks update in real time
  useEffect(() => {
    if (!authReady || !uid || !profileReady) return;
    void syncKeysToServer(apiKeys, devices);
  }, [authReady, uid, profileReady, apiKeys, devices, syncKeysToServer]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Tidak dapat menyelesaikan login Google. Pastikan popup diizinkan.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const refreshAll = async () => {
    // Collections sync live via Firestore onSnapshot; reload settings doc on explicit refresh
    try {
      const settingsSnap = await getDoc(doc(db, 'gatewaySettings', 'global'));
      if (settingsSnap.exists()) {
        setSettings(settingsSnap.data() as GatewaySettingsRecord);
      }
    } catch {
      // Optional settings doc
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
          Memuat NusaOTP...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LandingPage
        hostConfig={hostConfig}
        signingIn={signingIn}
        authError={authError}
        onSignIn={handleSignIn}
      />
    );
  }

  const quickActionLabel =
    activeTab === 'devices'
      ? 'Uji Kirim OTP'
      : activeTab === 'apikeys'
        ? 'Dokumentasi API'
        : 'Buat API Key';

  const handleQuickAction = () => {
    if (activeTab === 'devices') setActiveTab('otp');
    else if (activeTab === 'apikeys') setActiveTab('docs');
    else setActiveTab('apikeys');
  };

  return (
    <DashboardLayout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      userProfile={userProfile}
      isAdmin={isAdmin}
      hostConfig={hostConfig}
      onSignOut={handleSignOut}
      onQuickAction={handleQuickAction}
      quickActionLabel={quickActionLabel}
    >
      {activeTab === 'overview' && (
        <OverviewView
          userProfile={userProfile}
          devices={devices}
          apiKeys={apiKeys}
          logs={logs}
          hostConfig={hostConfig}
          loading={dataLoading && !userProfile}
          onNavigate={setActiveTab}
        />
      )}

      {activeTab === 'devices' && (
        <DevicesView uid={user.uid} devices={devices} hostConfig={hostConfig} onRefresh={refreshAll} />
      )}

      {activeTab === 'otp' && (
        <OtpPlaygroundView
          uid={user.uid}
          userProfile={userProfile}
          devices={devices}
          templates={templates}
          onRefresh={refreshAll}
        />
      )}

      {activeTab === 'apikeys' && (
        <ApiKeysView
          uid={user.uid}
          devices={devices}
          apiKeys={apiKeys}
          onRefresh={refreshAll}
          onCreatedRawKey={(raw) => setRecentRawKey(raw)}
        />
      )}

      {activeTab === 'docs' && (
        <ApiDocsView hostConfig={hostConfig} recentRawKey={recentRawKey} />
      )}

      {activeTab === 'logs' && <LogsView logs={logs} />}

      {activeTab === 'users' && (
        <UsersView
          currentUser={userProfile}
          isAdmin={isAdmin}
          allUsers={allUsers}
          settings={settings}
          onRefresh={refreshAll}
        />
      )}
    </DashboardLayout>
  );
}
