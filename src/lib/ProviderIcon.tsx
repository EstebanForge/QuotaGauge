import { providerIconColor, providerIconPath, providerIconViewBox } from './providerIconPaths';

interface Props {
  providerId: string;
  size?: number;
}

export default function ProviderIcon(props: Props) {
  const size = () => props.size ?? 18;
  const path = () => providerIconPath(props.providerId);
  const color = () => providerIconColor(props.providerId);
  const viewBox = () => providerIconViewBox(props.providerId);

  return (
    <svg
      class="provider-icon"
      width={size()}
      height={size()}
      viewBox={viewBox()}
      fill="none"
      aria-hidden="true"
    >
      <path d={path()} fill={color() ?? 'currentColor'} />
    </svg>
  );
}
