import { render } from '@solidjs/web';
import App from './App';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/components.css';
import './styles/widgets.css';

const target = document.getElementById('app');

if (!target) {
  throw new Error('QuotaGauge mount point was not found');
}

render(() => <App />, target);
