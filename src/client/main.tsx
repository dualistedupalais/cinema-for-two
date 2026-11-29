import { render } from 'preact';

function Bootstrap() {
  return <div>Cinema for Two</div>;
}

const root = document.getElementById('app');
if (root) render(<Bootstrap />, root);
