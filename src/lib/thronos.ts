import { createContext, useContext } from 'react';

export interface ThronosConfig {
  name: string;
  theme: 'light' | 'dark';
  language: 'en' | 'el';
  loginMode: 'password' | 'wallet' | 'both';
  services: { publicOrigin: string | null; chessApi: string; portal: string; solanaRpc: string };
}

const messages = {
  en: {
    privateGames: 'Private multiplayer', newGame: 'Create game', joinGame: 'Join game', joinInvite: 'Join private game',
    inviteLink: 'Invitation link', copyInvite: 'Copy link', copied: 'Link copied', myGames: 'My games',
    noGames: 'Your private games will appear here.', playBot: 'Play against the bot', localRankings: 'Practice rankings',
    easy: 'Easy', medium: 'Medium', hard: 'Hard', lobby: 'Back to lobby', signIn: 'Sign in', register: 'Create account',
    signOut: 'Sign out', wallet: 'Connect wallet', signWallet: 'Sign in with wallet', username: 'Username',
    password: 'Password', passwordHelp: 'Use 12–128 characters.', usernameHelp: 'Use 3–32 letters (A–Z), digits, underscores or hyphens.',
    loading: 'Loading…', retry: 'Retry', retryRequest: 'Retry request', reconnecting: 'Connection lost. Reconnecting…',
    white: 'White', black: 'Black', waiting: 'Waiting for opponent', active: 'In progress', completed: 'Finished',
    timeControl: 'Minutes per player', history: 'Move history', turn: 'Current turn', check: 'Check!', resign: 'Resign',
    promote: 'Promote pawn', q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight', cancel: 'Cancel',
    draw: 'Draw', whiteWins: 'White wins', blackWins: 'Black wins', checkmate: 'Checkmate', stalemate: 'Stalemate',
    insufficient_material: 'Insufficient material', repetition: 'Threefold repetition', fifty_moves: 'Fifty-move rule',
    timeout: 'Time expired', resignation: 'Resignation', portal: 'ThronosChain', noMoves: 'No moves yet.',
    yourTurn: 'Your turn', botTurn: 'Bot’s turn', practice: 'Practice', botResigned: 'You resigned',
    notFound: 'Page not found', unavailable: 'The service is temporarily unavailable.',
    invalid_credentials: 'Check your username and password.', username_taken: 'This username is already taken.',
    wallet_rejected: 'Wallet sign-in was interrupted.', invalid_wallet: 'The wallet signature expired or could not be verified.',
    login_disabled: 'This sign-in method is unavailable.', rate_limited: 'Too many attempts. Try again shortly.',
    invalid_action: 'Enter a valid invitation link or game action.', game_not_found: 'This game or invitation is unavailable.',
    own_invite: 'Send this invitation to another account.', game_full: 'This invitation has already been used.',
    game_inactive: 'This game is no longer active.', stale_version: 'The position changed. Review the board and try again.',
    wrong_turn: 'Wait for your turn.', illegal_move: 'That move is illegal.', request_id_reused: 'Start a new request.',
    sign_in_required: 'Sign in to continue.', uncertain: 'The server did not confirm the action. Retry to check it safely.',
  },
  el: {
    privateGames: 'Ιδιωτικές παρτίδες', newGame: 'Δημιουργία παρτίδας', joinGame: 'Συμμετοχή', joinInvite: 'Συμμετοχή σε ιδιωτική παρτίδα',
    inviteLink: 'Σύνδεσμος πρόσκλησης', copyInvite: 'Αντιγραφή συνδέσμου', copied: 'Ο σύνδεσμος αντιγράφηκε', myGames: 'Οι παρτίδες μου',
    noGames: 'Εδώ θα εμφανίζονται οι ιδιωτικές παρτίδες σου.', playBot: 'Παρτίδα με το bot', localRankings: 'Κατάταξη εξάσκησης',
    easy: 'Εύκολο', medium: 'Μέτριο', hard: 'Δύσκολο', lobby: 'Πίσω στο λόμπι', signIn: 'Σύνδεση', register: 'Δημιουργία λογαριασμού',
    signOut: 'Αποσύνδεση', wallet: 'Σύνδεση πορτοφολιού', signWallet: 'Είσοδος με πορτοφόλι', username: 'Όνομα χρήστη',
    password: 'Κωδικός', passwordHelp: 'Χρησιμοποίησε 12–128 χαρακτήρες.', usernameHelp: 'Χρησιμοποίησε 3–32 λατινικά γράμματα, ψηφία, κάτω παύλες ή παύλες.',
    loading: 'Φόρτωση…', retry: 'Επανάληψη', retryRequest: 'Επανάληψη αιτήματος', reconnecting: 'Η σύνδεση χάθηκε. Γίνεται επανασύνδεση…',
    white: 'Λευκά', black: 'Μαύρα', waiting: 'Αναμονή αντιπάλου', active: 'Σε εξέλιξη', completed: 'Ολοκληρώθηκε',
    timeControl: 'Λεπτά ανά παίκτη', history: 'Ιστορικό κινήσεων', turn: 'Σειρά', check: 'Σαχ!', resign: 'Εγκατάλειψη',
    promote: 'Προαγωγή πιονιού', q: 'Βασίλισσα', r: 'Πύργος', b: 'Αξιωματικός', n: 'Ίππος', cancel: 'Ακύρωση',
    draw: 'Ισοπαλία', whiteWins: 'Κερδίζουν τα λευκά', blackWins: 'Κερδίζουν τα μαύρα', checkmate: 'Ματ', stalemate: 'Πατ',
    insufficient_material: 'Ανεπαρκές υλικό', repetition: 'Τριπλή επανάληψη', fifty_moves: 'Κανόνας 50 κινήσεων',
    timeout: 'Λήξη χρόνου', resignation: 'Εγκατάλειψη', portal: 'ThronosChain', noMoves: 'Καμία κίνηση ακόμη.',
    yourTurn: 'Η σειρά σου', botTurn: 'Σειρά του bot', practice: 'Εξάσκηση', botResigned: 'Εγκατέλειψες την παρτίδα',
    notFound: 'Η σελίδα δεν βρέθηκε', unavailable: 'Η υπηρεσία είναι προσωρινά μη διαθέσιμη.',
    invalid_credentials: 'Έλεγξε το όνομα χρήστη και τον κωδικό σου.', username_taken: 'Το όνομα χρήστη χρησιμοποιείται ήδη.',
    wallet_rejected: 'Η είσοδος με πορτοφόλι διακόπηκε.', invalid_wallet: 'Η υπογραφή έληξε ή δεν επαληθεύτηκε.',
    login_disabled: 'Αυτός ο τρόπος εισόδου δεν είναι διαθέσιμος.', rate_limited: 'Πολλές προσπάθειες. Δοκίμασε ξανά σε λίγο.',
    invalid_action: 'Χρησιμοποίησε έγκυρο σύνδεσμο πρόσκλησης ή κίνηση.', game_not_found: 'Η παρτίδα ή η πρόσκληση δεν είναι διαθέσιμη.',
    own_invite: 'Στείλε την πρόσκληση σε άλλον λογαριασμό.', game_full: 'Η πρόσκληση έχει ήδη χρησιμοποιηθεί.',
    game_inactive: 'Η παρτίδα έχει λήξει.', stale_version: 'Η θέση άλλαξε. Έλεγξε τη σκακιέρα και δοκίμασε ξανά.',
    wrong_turn: 'Περίμενε τη σειρά σου.', illegal_move: 'Η κίνηση δεν επιτρέπεται.', request_id_reused: 'Ξεκίνα νέο αίτημα.',
    sign_in_required: 'Συνδέσου για να συνεχίσεις.', uncertain: 'Ο διακομιστής δεν επιβεβαίωσε την ενέργεια. Μπορείς να την επαναλάβεις με ασφάλεια.',
  },
};

export const ThronosContext = createContext<ThronosConfig | null>(null);

export function useThronos() {
  const config = useContext(ThronosContext);
  const text = messages[config.language];
  return { config, text, errorText: (code: string) => Object.prototype.hasOwnProperty.call(text, code) ? text[code as keyof typeof text] : text.unavailable };
}
