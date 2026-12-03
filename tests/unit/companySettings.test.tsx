import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BrandingProvider } from '../../src/context/BrandingContext';
import { MobileMenuDrawer } from '../../src/components/layout/MobileMenuDrawer';

describe('Company settings drawer', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('navigates through the existing tab callback and marks the active destination', () => {
    const onTabChange = vi.fn();
    const onClose = vi.fn();

    render(
      <BrandingProvider>
        <MobileMenuDrawer
          isOpen
          activeTab="accounts"
          onTabChange={onTabChange}
          onClose={onClose}
        />
      </BrandingProvider>
    );

    expect(screen.getByRole('button', { name: /Accounts/ })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: /Dashboard/ }));

    expect(onTabChange).toHaveBeenCalledWith('dashboard');
    expect(onClose).toHaveBeenCalled();
  });

  it('saves a non-empty company name persistently', () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <BrandingProvider>
        <MobileMenuDrawer isOpen activeTab="dashboard" onTabChange={vi.fn()} onClose={onClose} />
      </BrandingProvider>
    );

    fireEvent.change(screen.getByLabelText('Company name'), {
      target: { value: 'Vetri Water Care' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));

    expect(screen.getByText('Company name saved.')).toBeInTheDocument();
    unmount();

    render(
      <BrandingProvider>
        <MobileMenuDrawer isOpen activeTab="dashboard" onTabChange={vi.fn()} onClose={onClose} />
      </BrandingProvider>
    );
    expect(screen.getByLabelText('Company name')).toHaveValue('Vetri Water Care');
  });

  it('validates logo files and persists an accepted image after confirmation', async () => {
    render(
      <BrandingProvider>
        <MobileMenuDrawer isOpen activeTab="dashboard" onTabChange={vi.fn()} onClose={vi.fn()} />
      </BrandingProvider>
    );

    const fileInput = screen.getByLabelText('Choose company logo');
    fireEvent.change(fileInput, {
      target: { files: [new File(['not an image'], 'logo.svg', { type: 'image/svg+xml' })] }
    });
    expect(screen.getByText('Choose a PNG, JPEG, or WebP image.')).toBeInTheDocument();

    fireEvent.change(fileInput, {
      target: { files: [new File([new Uint8Array(1_000_001)], 'large.png', { type: 'image/png' })] }
    });
    expect(screen.getByText('The image must be 1 MB or smaller.')).toBeInTheDocument();

    fireEvent.change(fileInput, {
      target: { files: [new File(['image'], 'logo.png', { type: 'image/png' })] }
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save logo' }));

    await waitFor(() => {
      expect(window.localStorage.getItem('vws_company_logo')).toMatch(/^data:image\/png;base64,/);
    });
  });
});
