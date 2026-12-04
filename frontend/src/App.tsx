import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/AppLayout';
import { CampaignListPage } from './pages/CampaignListPage';
import { CreateCampaignPage } from './pages/CreateCampaignPage';
import { SettingsPage } from './pages/SettingsPage';
import { CampaignLayout } from './pages/campaign/CampaignLayout';
import { CampaignOverviewPage } from './pages/campaign/CampaignOverviewPage';
import { ProcessingStepPage } from './pages/campaign/ProcessingStepPage';
import { PromptsStepPage } from './pages/campaign/PromptsStepPage';
import { ResultsStepPage } from './pages/campaign/ResultsStepPage';
import { UploadStepPage } from './pages/campaign/UploadStepPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Navigate to="/campaigns" replace />} />
          <Route path="/campaigns" element={<CampaignListPage />} />
          <Route path="/campaigns/new" element={<CreateCampaignPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/campaigns/:id" element={<CampaignLayout />}>
            <Route index element={<Navigate to="overview" replace />} />
            <Route path="overview" element={<CampaignOverviewPage />} />
            <Route path="upload" element={<UploadStepPage />} />
            <Route path="prompts" element={<PromptsStepPage />} />
            <Route path="processing" element={<ProcessingStepPage />} />
            <Route path="results" element={<ResultsStepPage />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
