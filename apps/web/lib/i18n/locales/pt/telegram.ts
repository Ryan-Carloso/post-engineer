export const telegramStrings = {
  accounts: {
    telegramLabel: 'Telegram',
    telegramDescription: 'Publique vídeos, fotos e áudio nos seus canais e grupos do Telegram com o seu próprio bot.',
    telegramConnectTitle: 'Conectar Telegram',
    telegramConnectHint:
      'O Telegram não tem OAuth: você publica através de um bot que cria no @BotFather. O token do bot fica guardado encriptado e nunca é mostrado novamente.',
    telegramTokenLabel: 'Token do bot (do @BotFather)',
    telegramChatLabel: 'ID do chat ou @usuário',
    telegramConnect: 'Conectar Telegram',
    telegramKindChannel: 'Canal',
    telegramKindGroup: 'Grupo',
    telegramSetupTitle: 'Como configurar',
    telegramSetupBotFather: 'Abra o @BotFather no Telegram, envie /newbot e siga os passos. Copie o token que ele enviar.',
    telegramSetupAddChannel: 'Abra o seu canal, adicione o bot como administrador e dê a ele permissão para publicar mensagens.',
    telegramSetupAddGroup: 'Abra o seu grupo e adicione o bot como membro. Se o grupo só deixar administradores enviar mensagens, promova o bot a administrador.',
    telegramSetupChatId: 'Cole o @usuário público do chat, ou o ID numérico dele (canais e supergrupos começam com -100). Dica: sem um @usuário público, envie uma mensagem no chat — ou encaminhe uma mensagem dele para o seu bot — e abra https://api.telegram.org/bot<TOKEN>/getUpdates com o seu token; o ID está em chat.id (em forward_from_chat.id, se você encaminhou). Não compartilhe esse link: ele contém o seu token.',
    telegramSecurityHint:
      'O token do bot é como uma senha: quem o tiver pode publicar como o seu bot. Mantenha-o privado — se vazar, revogue-o com /revoke no @BotFather.',
    telegramConnectError: 'Não foi possível conectar o Telegram. Verifique o token do bot, o chat e se o bot pode publicar lá.',
    telegramErrorToken: 'O Telegram recusou o token do bot. Copie um token novo no @BotFather e tente de novo.',
    telegramErrorChatNotFound: 'O Telegram não encontrou esse chat. Confira o ID ou o @usuário, e se o bot foi adicionado a ele.',
    telegramErrorIsGroup: 'Esse chat é um grupo, não um canal. Escolha Grupo acima e tente de novo.',
    telegramErrorIsChannel: 'Esse chat é um canal, não um grupo. Escolha Canal acima e tente de novo.',
    telegramErrorNotMember: 'O bot ainda não está nesse chat. Adicione-o no Telegram primeiro e tente de novo.',
    telegramErrorCannotPost: 'O bot ainda não pode publicar lá. Torne-o administrador com permissão de publicar (canal) ou deixe-o enviar mensagens (grupo).',
  },
};
