// 외부 전송 고지(12-nfr 9.2 ①, NFR-801). 문구는 `src/lib/privacy/notice.ts`에만 둔다. 동의 기록은 남기지 않는다.
import {
  PRIVACY_NOTICE_PROVIDER_TERMS,
  PRIVACY_NOTICE_SUMMARY,
  PRIVACY_PROVIDER_TERMS_URL,
  privacyNoticeVersion,
} from '@/lib/privacy/notice';

export function PrivacyNotice({ variant }: Readonly<{ variant: 'summary' }>) {
  return (
    <aside
      aria-label="외부 전송 고지"
      data-variant={variant}
      data-notice-version={privacyNoticeVersion}
      className="flex flex-col gap-1 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground"
    >
      <p>{PRIVACY_NOTICE_SUMMARY}</p>
      <p>
        {PRIVACY_NOTICE_PROVIDER_TERMS}{' '}
        <a
          href={PRIVACY_PROVIDER_TERMS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2"
        >
          Anthropic 상용 약관
        </a>
      </p>
    </aside>
  );
}
