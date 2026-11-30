import LoginClient from './LoginClient';
import { loginMetadata } from './login-seo';

export const metadata = loginMetadata;

export default function LoginPage() {
  return <LoginClient />;
}
