import { Router } from "express";
import passport from "../config/passport";
import { env } from "../config/env";

const router = Router();

router.get("/google", (req, res, next) => {
  if (
    !env.GOOGLE_CLIENT_ID ||
    !env.GOOGLE_CLIENT_SECRET ||
    !env.GOOGLE_CALLBACK_URL
  ) {
    res.status(503).json({
      success: false,
      message: "Google OAuth credentials are not configured",
    });
    return;
  }

  passport.authenticate("google", {
    scope: ["profile", "email"],
    prompt: "select_account",
  })(req, res, next);
});

router.get(
  "/google/callback",
  passport.authenticate("google", {
    failureRedirect: `${env.FRONTEND_URL}/login?error=google`,
  }),
  (_req, res) => {
    res.redirect(env.FRONTEND_URL);
  }
);

router.get("/me", (req, res) => {
  if (!req.isAuthenticated() || !req.user) {
    res.status(401).json({
      success: false,
      authenticated: false,
      user: null,
    });
    return;
  }

  res.json({
    success: true,
    authenticated: true,
    user: req.user,
  });
});

router.post("/logout", (req, res) => {
  req.logout((logoutError) => {
    if (logoutError) {
      res.status(500).json({
        success: false,
        message: "Unable to log out",
      });
      return;
    }

    req.session.destroy((sessionError) => {
      if (sessionError) {
        res.status(500).json({
          success: false,
          message: "Unable to end the session",
        });
        return;
      }

      res.clearCookie("reachflow.sid");
      res.json({ success: true, message: "Logged out successfully" });
    });
  });
});

export default router;
