import quotaGaugeMark from '../assets/quotagauge-mark.png';

interface Props {
  size?: number;
  decorative?: boolean;
}

export default function QuotaGaugeMark(props: Props) {
  const size = () => props.size ?? 18;
  const decorative = () => props.decorative ?? true;

  return (
    <img
      class="quotagauge-mark"
      src={quotaGaugeMark}
      width={size()}
      height={size()}
      alt={decorative() ? '' : 'QuotaGauge'}
      aria-hidden={decorative() ? 'true' : 'false'}
      draggable={false}
    />
  );
}
