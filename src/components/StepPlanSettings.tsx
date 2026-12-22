import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Check, LockKeyhole, Trash2 } from 'lucide-react';
import { PROVIDER_MODELS, STEP_PLAN_BASE_URL } from '../../shared/aiProviderConfig';

type Props = {
  model: string;
  onModelChange: (model: string) => void;
  english: boolean;
  disabled: boolean;
  onRemoved: () => void;
};
export interface StepPlanControl { save: () => Promise<void> }
const path = '/api/desktop/step-plan';

// The password is write-only. Never hydrate it into component state or a draft.
export default forwardRef<StepPlanControl, Props>(function StepPlanSettings({
  model, onModelChange, english, disabled, onRemoved,
}, ref) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'loading' | 'configured' | 'empty' | 'error'>('loading');
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failure, setFailure] = useState('');
  const configured = state === 'configured';
  const unavailable = english ? 'Desktop credential storage is unavailable.' : '无法访问本机密钥，请检查桌面服务。';

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    void fetch(path, { cache: 'no-store', signal }).then(async response => {
      const data = await response.json();
      if (!response.ok || typeof data?.configured !== 'boolean') throw new Error();
      if (!controller.signal.aborted) setState(data.configured ? 'configured' : 'empty');
    }).catch(() => { if (!controller.signal.aborted) setState('error'); });
    return () => controller.abort();
  }, []);

  useImperativeHandle(ref, () => ({
    async save() {
      if (configured && !editing && !removing) return;
      if (state !== 'empty' && !(configured && editing)) throw new Error(unavailable);
      const field = input.current;
      if (!field?.value.trim()) throw new Error(english ? 'Enter your personal Step Plan key.' : '请输入个人 Step Plan 密钥。');
      const response = await fetch(path, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: field.value.trim() }),
      }).catch(() => null);
      if (!response?.ok || !(await response.json().catch(() => ({}))).configured) {
        throw new Error(english ? 'Could not save your key. Check the key and local storage.' : '密钥未保存，请检查密钥格式和本机加密存储。');
      }
      field.value = '';
      setState('configured');
      setEditing(false);
    },
  }), [state, editing, removing, english]);

  async function remove() {
    setRemoving(true);
    try {
      const response = await fetch(path, { method: 'DELETE' });
      if (!response.ok || (await response.json()).configured !== false) throw new Error();
      setState('empty');
      setConfirm(false);
      setFailure('');
      onRemoved();
    } catch { setFailure(unavailable); }
    finally { setRemoving(false); }
  }

  const fieldClass = 'w-full rounded-lg border border-scholar-600 bg-scholar-950 px-3 py-2 text-sm text-scholar-100 focus:outline-none focus:ring-2 focus:ring-accent/50';
  return (
    <section className="rounded-xl border border-scholar-700 bg-scholar-950/50 p-3 space-y-3 text-xs leading-relaxed text-scholar-200" aria-label="Step Plan" data-i18n-skip="true">
      <div className="flex flex-wrap items-center gap-2">
        <LockKeyhole size={15} className="text-accent" />
        <strong className="mr-auto text-scholar-50">Step Plan</strong>
        {configured && <span className="inline-flex items-center gap-1 text-accent"><Check size={14}/>{english ? 'Configured on this PC' : '本机已配置'}</span>}
      </div>
      <label className="block space-y-1">
        <span>{english ? 'Model' : '模型'}</span>
        <select className={fieldClass} value={model} disabled={disabled} onChange={event => onModelChange(event.target.value)}>
          {PROVIDER_MODELS['step-plan'].map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      {state === 'loading' && <span>{english ? 'Checking…' : '正在检查密钥状态…'}</span>}
      {state === 'error' && <p role="alert">{unavailable}</p>}
      {configured && !editing && (
        <div className="flex flex-wrap items-center gap-3">
          {confirm ? <>
            <span>{english ? 'Remove the key from this PC?' : '从本机移除密钥？'}</span>
            <button type="button" disabled={removing || disabled} className="text-[var(--color-danger)]" onClick={remove}>{english ? 'Remove' : '确认移除'}</button>
            <button type="button" disabled={removing} onClick={() => setConfirm(false)}>{english ? 'Cancel' : '取消'}</button>
          </> : <>
            <button type="button" disabled={disabled} className="text-accent" onClick={() => setEditing(true)}>{english ? 'Replace key' : '更换密钥'}</button>
            <button type="button" disabled={disabled} className="inline-flex items-center gap-1" onClick={() => setConfirm(true)}><Trash2 size={13}/>{english ? 'Remove key' : '移除密钥'}</button>
          </>}
        </div>
      )}
      {(state === 'empty' || editing) && <>
        <label className="block space-y-1">
          <span>{english ? 'Personal Step Plan key' : '个人 Step Plan 密钥'}</span>
          <input ref={input} type="password" autoComplete="new-password" spellCheck={false}
            className={fieldClass} maxLength={512} readOnly={disabled} />
        </label>
        {editing && <button type="button" disabled={disabled} onClick={() => setEditing(false)}>{english ? 'Cancel replacement' : '取消更换'}</button>}
      </>}
      {failure && <p role="alert">{failure}</p>}
      <p>{english ? 'Uses your personal subscription. The key stays encrypted on this device and cannot be displayed here.' : '使用个人订阅额度。密钥在本机加密保存，保存后无法在此查看。'}</p>
      <code className="block break-all text-[11px]">{STEP_PLAN_BASE_URL}</code>
    </section>
  );
});
