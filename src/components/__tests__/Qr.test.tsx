import { render, screen } from '@testing-library/react-native';

import { Qr } from '../Qr';

describe('QR codes say what they are to a screen reader', () => {
  it('uses the label it is given, so an invite is not read out as a Recovery Kit', async () => {
    await render(<Qr text="https://almari.blackmonkey.in/join/test" label="Invite link for Riya, as a QR code" testID="invite-qr" />);
    expect(screen.getByLabelText('Invite link for Riya, as a QR code')).toBeTruthy();
    expect(screen.queryByLabelText('Recovery Kit QR code')).toBeNull();
  });
});
