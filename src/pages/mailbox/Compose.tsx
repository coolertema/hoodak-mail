import { ComposeEmail } from '@/components/shared/ComposeEmail';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';

export default function ComposePage() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const draft = location.state as { accountKey?: string; to?: string; subject?: string; body?: string } | undefined;
    const initialValues = draft?.accountKey === user?.accountKey ? draft : undefined;

    return (
        <div className="container max-w-3xl py-8">
            <h1 className="text-2xl font-bold mb-6">
                {initialValues?.to ? 'Ответить' : 'Новое письмо'}
            </h1>
            <ComposeEmail 
                onClose={() => navigate('/sent')} 
                initialValues={initialValues}
            />
        </div>
    );
}
