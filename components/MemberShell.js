'use client';
import { useEffect, useState } from 'react';
import StandaloneShell from './StandaloneShell';
import { bindMemberStorage } from '../packages/studio/src/lib/assets/storageManager.js';

export default function MemberShell({ identityKey, ...props }) {
  const [bound, setBound] = useState(null);
  useEffect(() => {
    const release = bindMemberStorage(identityKey);
    setBound(identityKey);
    return release;
  }, [identityKey]);
  return bound && bound === identityKey ? <StandaloneShell {...props} /> : null;
}
