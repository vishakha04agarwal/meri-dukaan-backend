import express from "express";
import cors from "cors";
import unifiedPosApi from "./routes/unifiedPosApi.mjs";

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "15mb" }));
app.use(express.urlencoded({ extended: true, limit: "15mb" }));

app.use("/api", unifiedPosApi);

app.listen(PORT, () => {
  console.log(`Meri Dukaan Backend running on http://localhost:${PORT}`);
});