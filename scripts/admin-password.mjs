import { emitKeypressEvents } from 'node:readline';
import { MIN_ADMIN_PASSWORD_LENGTH, normalizeAdminEmail, setOwnerPassword, validAdminEmail } from '../src/services/admin-auth.mjs';

const { stdin, stdout } = process;

function promptPassword(label) {
  return new Promise((resolve, reject) => {
    let value = '';
    stdout.write(label);
    emitKeypressEvents(stdin);
    const previousRawMode = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    function finish() {
      stdin.off('keypress', keypress);
      stdin.setRawMode(previousRawMode);
      stdin.pause();
      stdout.write('\n');
    }

    function keypress(text, key) {
      if (key.ctrl && key.name === 'c') {
        finish();
        reject(new Error('Operação cancelada.'));
      } else if (key.name === 'return' || key.name === 'enter') {
        finish();
        resolve(value);
      } else if (key.name === 'backspace') {
        value = Array.from(value).slice(0, -1).join('');
      } else if (text && !key.ctrl && !key.meta && !/\p{Cc}/u.test(text) && Buffer.byteLength(value + text) <= 256) {
        value += text;
      }
    }
    stdin.on('keypress', keypress);
  });
}

async function readPassword() {
  if (stdin.isTTY) {
    const password = await promptPassword(`Nova senha do painel (mínimo ${MIN_ADMIN_PASSWORD_LENGTH} caracteres): `);
    const confirmation = await promptPassword('Confirme a senha: ');
    if (password !== confirmation) throw new Error('As senhas não conferem.');
    return password;
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of stdin) {
    length += chunk.length;
    if (length > 1024) throw new Error('Senha longa demais.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

try {
  const [, , emailArg, name = ''] = process.argv;
  const email = normalizeAdminEmail(emailArg);
  if (!validAdminEmail(email)) {
    throw new Error('Uso: npm.cmd run admin:owner -- seu@email.com "Seu nome"');
  }
  const result = setOwnerPassword(email, name.trim(), await readPassword());
  console.log(result === 'created' ? 'Conta proprietária cadastrada.' : 'Senha atualizada. Sessões anteriores desta conta foram encerradas.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
