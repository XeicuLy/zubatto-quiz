import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Button } from '@/components/ui/button';

import { GitHubMark } from './github-mark';

describe('GitHubMark', () => {
  it('ボタンに入れても読み上げに入らず、ボタンの名前は文字だけになる', () => {
    render(
      <Button>
        <GitHubMark />
        GitHub でログイン
      </Button>,
    );

    const button = screen.getByRole('button', { name: 'GitHub でログイン' });
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
