import {createRoot} from "react-dom/client";
import CoachPanel from "../client/CoachPanel";
import "../client/styles.css";
import "../client/trainingPanel.css";
const root=document.getElementById("root");
if(!root)throw Error("Missing root");
const getToken=async()=> "mock-token";
createRoot(root).render(<main className="training-panel"><CoachPanel getToken={getToken}/></main>);
