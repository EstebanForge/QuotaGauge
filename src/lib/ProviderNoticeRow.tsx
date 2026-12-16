import Icon from './Icon';
import type { ProviderNotice } from './types';

interface Props {
  notice: ProviderNotice;
}

export default function ProviderNoticeRow(props: Props) {
  return (
    <div
      class={`provider-notice-row provider-notice-row--${props.notice.tone}`}
      role={props.notice.tone === 'warning' ? 'status' : undefined}
    >
      <span class="provider-notice-icon">
        <Icon name="warning" size={12} strokeWidth={2} />
      </span>
      <span class="provider-notice-copy">
        <strong>{props.notice.title}</strong>
        <small>{props.notice.message}</small>
      </span>
    </div>
  );
}
