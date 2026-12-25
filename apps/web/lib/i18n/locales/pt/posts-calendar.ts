export const postsCalendarStrings = {
  posts: {
    subtitle: 'Calendário das publicações feitas pela web e pelo seu agente no MCP.',
    newPostAction: 'Novo post',
    subtitleLoadError: 'Calendário indisponível. Os filtros estão desativados.',
    calendarPrevMonth: 'Mês anterior',
    calendarNextMonth: 'Próximo mês',
    calendarToday: 'Hoje',
    calendarGoToToday: 'Ir para hoje',
    calendarTruncated:
      'Este mês tem mais publicações do que o limite de {count}; algumas não aparecem.',
    calendarDayHeading: 'Publicações de {date}',
    calendarDayPanelClose: 'Fechar publicações do dia',
    calendarDayPostCountOne: '1 publicação',
    calendarDayPostCountMany: '{count} publicações',
    calendarDayNone: 'Nenhuma publicação neste dia.',
    calendarDayNoneHint: 'Nenhuma publicação neste dia. Crie uma no botão "Novo post".',
    calendarMonthEmptyTitle: 'Nenhuma publicação em {month}',
    calendarMonthEmptyHint: 'Nenhuma publicação neste mês. Crie uma no botão "Novo post".',
    calendarMonthHeading: 'Publicações de {month}',
    filterMonthEmptyTitle: 'Nenhuma publicação com este filtro em {month}',
    clearFilters: 'Limpar filtros',
    accountEmptyTitle: 'Nenhuma publicação ainda',
    accountEmptyHint: 'Crie a primeira no botão "Novo post".',
    filterEmptyHint: 'Mude a rede, a conta ou o status para ver outras publicações.',
    groupPublished: 'Sucesso',
    groupFailed: 'Falhou',
    groupScheduled: 'Agendado',
    calendarLegend: 'Legenda do calendário',
    cardFailedPermanent: 'Esta publicação falhou.',
    cardScheduleAgain: 'Agendar de novo',
    retryButton: 'Tentar de novo',
    retryError: 'Não foi possível tentar de novo. Tente novamente.',
    retryKeptHint: 'A mídia fica guardada por {days} dias para você tentar de novo.',
    retryMediaExpired: 'A mídia desta publicação expirou. Agende de novo.',
    retryPartial: 'Algumas contas não publicaram.',
    editPost: 'Editar publicação',
    editUnsavedChanges: 'Alterações por guardar',
    editFieldChanged: 'alterado — por guardar',
    editFixMarkedField: 'Corrige o campo marcado para tentar de novo',
    editSaveError: 'Não foi possível salvar. Tente de novo.',
    editSavedSuccess: 'Editado com sucesso',
    editTitleRequired: 'O título é obrigatório e não pode ficar vazio.',
    editDescriptionRequired: 'A descrição é obrigatória e não pode ficar vazia.',
    editDescriptionPlaceholder: 'Escreve a descrição…',
    editFailedTitleEmpty: 'Falhou porque o título está vazio — corrige o campo marcado abaixo.',
    editFailedDescriptionEmpty: 'Falhou porque a descrição está vazia — corrige o campo marcado abaixo.',
    editFailedFirstCommentEmpty: 'Falhou porque o primeiro comentário está vazio — corrige o campo marcado abaixo.',
    editTitleFailedCause: 'Título obrigatório — foi isto que fez a publicação falhar.',
    editDescriptionFailedCause: 'Descrição obrigatória — foi isto que fez a publicação falhar.',
    editFirstCommentFailedCause: 'Primeiro comentário obrigatório — foi isto que fez a publicação falhar.',
    editFieldFailedCause: 'Foi este campo que fez a publicação falhar — corrige-o abaixo.',
    editFailedFieldMarked: 'A publicação falhou neste campo — corrige o campo marcado abaixo.',
    cardExpired: 'Esta publicação expirou.',
    cardDetails: 'Ver detalhes',
    failureUploadLimit:
      '{provider} não publicou porque a conta atingiu o limite de envios. Isso costuma liberar sozinho.',
    failureUploadLimitDone:
      '{provider} não publicou porque a conta atingiu o limite de envios. Isso costuma liberar sozinho. As tentativas automáticas já acabaram; você pode remarcar mais tarde.',
    failureRcQuota:
      '{provider} não publicou porque a conta Hive não tem RC mana suficiente agora. O RC mana regenera sozinho, então esta publicação retoma automaticamente; fazer power up de HIVE é opcional.',
    publishedLate:
      '{provider} publicou este vídeo depois do horário marcado. O horário original já tinha passado, então ele saiu assim que o envio deu certo.',
    failureContentRejected:
      '{provider} recusou esta publicação. O conteúdo ou a mídia precisa de um ajuste. Só você pode corrigir.',
    failureEndpointUnavailable:
      'O {provider} não publicou porque o endereço da API está indisponível ou recusou a publicação. Confira a URL da instância da conta ou reconecte a conta.',
    failureRejected: '{provider} não publicou. O motivo exato não foi reconhecido.',
    failureSuspended: 'A conta do {provider} está suspensa. A publicação volta quando a suspensão cair — reconectar não resolve.',
    failureScopes: 'A conta do {provider} precisa de mais permissões. Reconecte e aceite todas as permissões pedidas.',
    failureSiteUrl:
      'A conta do {provider} está com a URL do site ou o caminho da API errado. Reconecte com a URL correta da Admin API.',
    failurePermissionDenied:
      'O {provider} recusou esta publicação porque o usuário conectado não tem permissão para publicar ou enviar mídia. Verifique o papel e as permissões da conta no provedor e tente de novo.',
    failureProviderUnavailable:
      'Não foi possível acessar o {provider} na URL do site configurada ou a API está bloqueada. Verifique a URL e se a REST API está ativa e não bloqueada, depois tente de novo.',
    failureProviderUnavailableGeneric:
      'Não foi possível acessar o {provider}. Verifique a conexão da conta com o provedor, depois tente de novo.',
    failurePlanRequired: 'A publication do {provider} precisa de um plano Hashnode Pro ativo para publicar. Ative o Pro na publication e remarque a publicação.',
    failurePublicationPermission: 'A conta do {provider} consegue ver esta publication, mas não tem permissão para publicar nela. Peça acesso de publicação ao dono da publication ou conecte uma publication onde você possa publicar.',
    failurePublicationNotFound: 'Não foi possível encontrar a publication do {provider}. Reconecte a conta Hashnode e escolha uma publication Pro existente.',
    failureRetriesExhausted: '{provider} não publicou depois de {attempts} tentativas.',
    failureRetryAt: 'Nova tentativa automática marcada para {retryAt}. Não precisa fazer nada; não fique esperando por ela agora.',
    failureUnknown: '{provider} não publicou. Não foi possível confirmar o motivo.',
    failureAccessLapsedRemoved:
      'O {provider} não publicou porque o acesso desta conta acabou. O item agendado foi removido do {provider}: restaure o acesso e remarque a publicação.',
    failureAccessLapsedKept:
      'O {provider} não publicou porque o acesso desta conta acabou. Não foi possível remover o item agendado do {provider}: apague-o lá antes de remarcar.',
    cardOpenDetail: 'Abrir publicação: {title}',
    cardPersonaLabel: 'Persona',
    userNoticeEmail:
      '{provider} não publicou porque o email desta conta não está verificado. Isto é um problema da sua conta. Só você pode resolver: verifique o email no {provider}.',
    userNoticeSiteUrl:
      'O {provider} não publicou porque a URL do site ou o caminho da API salvos estão errados. Isto é um problema da sua conta. Só você pode resolver: reconecte o {provider} com a URL correta da Admin API.',
    userNoticeReconnect:
      '{provider} não publicou porque esta conta precisa de ser reconectada. Isto é um problema da sua conta. Só você pode resolver: reconecte o {provider}.',
    userNoticeUnknown:
      'O {provider} pode já ter publicado este vídeo, mas o registro da publicação se perdeu. Confira no {provider} antes de publicar de novo: esta publicação não vai tentar sozinha outra vez.',
    loadErrorCalendar: 'Não foi possível carregar o calendário de publicações.',
    loadErrorSupporting: 'Não foi possível carregar as informações das publicações.',
    loadErrorAccounts: 'Não foi possível carregar os nomes das contas.',
    loadErrorRetry: 'Tentar de novo',
    loadingPosts: 'Carregando as publicações…',
    firstCommentLabel: 'Primeiro comentário',
    firstCommentHint:
      'Publicado como comentário logo após o post sair em {networks}. As outras redes ignoram este campo. Máximo de {max} caracteres.',
    firstCommentNone: 'Sem primeiro comentário',
    firstCommentRequired: 'O primeiro comentário é obrigatório nas redes selecionadas e não pode ficar vazio.',
    editFirstComment: 'Editar primeiro comentário',
    firstCommentSaveError: 'Não foi possível salvar o primeiro comentário. Tente de novo.',
    commentWarningFailed:
      '{provider} publicou o post, mas o primeiro comentário não saiu. O post continua no ar.',
    commentWarningReconnect:
      '{provider} publicou o post, mas o primeiro comentário precisa de uma permissão nova. Reconecte a conta do {provider} e tente de novo.',
    commentWarningUnsupportedChat:
      '{provider} publicou o post, mas o bot não consegue comentar em post de canal, então o primeiro comentário foi ignorado. Em grupos, ele responde ao post.',
    commentWarningTooLong:
      '{provider} publicou o post, mas o primeiro comentário passa do limite de caracteres da rede e foi ignorado.',
  },
} as const;
