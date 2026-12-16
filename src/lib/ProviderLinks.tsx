import { For } from 'solid-js';
import Icon from './Icon';
import type { ProviderLink } from './types';

interface Props {
  links: ProviderLink[];
  onOpen: (linkIndex: number) => void;
}

export default function ProviderLinks(props: Props) {
  const columns = () => Math.min(3, Math.max(1, props.links.length));

  return (
    <div class="provider-links" style={{ '--provider-link-columns': String(columns()) }}>
      <For each={props.links}>
        {(link, linkIndex) => (
          <button
            type="button"
            aria-label={`${link.label}, opens in browser`}
            onClick={() => props.onOpen(linkIndex())}
          >
            <span>{link.label}</span>
            <Icon name="external-link" size={10} strokeWidth={1.8} />
          </button>
        )}
      </For>
    </div>
  );
}
